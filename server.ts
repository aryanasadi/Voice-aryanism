import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type {
  AccentTheme,
  AdminOverview,
  ChannelType,
  NoiseCancellationMode,
  PaymentGatewayId,
  UserStatus,
  VoiceParticipant,
} from './src/types.ts';
import {
  activatePlanForUser,
  addAudit,
  canAccessChannel,
  channels,
  createSessionRecord,
  db,
  DEFAULT_PREFERENCES,
  deleteSession,
  desc,
  ensureSeeded,
  eq,
  findSessionUser,
  getActivePlans,
  getAllChannels,
  getAllPlans,
  getAllServers,
  getBootstrapStats,
  getChannelById,
  getRecentAuditLogs,
  getUserById,
  getUserByIdentifier,
  hasAdmin,
  hasEnvAdmin,
  isUserPremium,
  messages,
  plans,
  sessions,
  toChannel,
  toMessage,
  toPlan,
  toSafeUser,
  toTransaction,
  transactions,
  upsertFirebaseUser,
  users,
  type DbUser,
} from './src/db/repository.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import {
  createOpaqueToken,
  createRateLimiter,
  hashPassword,
  hashToken,
  isValidEmail,
  isValidUsername,
  resolveBaseUrl,
  safeId,
  sanitizeText,
  securityHeadersMiddleware,
  verifyPassword,
} from './server/security.ts';
import {
  fetchAbanInvoice,
  getGatewayStatuses,
  initiateGatewayPayment,
  simulateAbanTestPayment,
  verifyAbanWebhookSignature,
  verifyZarinpal,
  verifyZibal,
} from './server/payments.ts';

interface AuthedRequest extends Request {
  authUser?: DbUser;
  authTokenHash?: string;
}

const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

async function createSessionForUser(user: DbUser, userAgent: string): Promise<string> {
  const rawToken = createOpaqueToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await createSessionRecord(tokenHash, user.id, sanitizeText(userAgent, 180) || 'Browser', expiresAt);
  return rawToken;
}

async function resolveUserFromToken(
  rawToken: string | undefined
): Promise<{ user: DbUser; tokenHash?: string } | null> {
  if (!rawToken || rawToken.length < 24) return null;

  // 1) Try verifying as a Firebase Auth ID token first (JWT format has two dots)
  if (rawToken.split('.').length === 3) {
    try {
      const decoded = await adminAuth.verifyIdToken(rawToken);
      const user = await upsertFirebaseUser({
        uid: decoded.uid,
        email: decoded.email || `${decoded.uid}@firebase.local`,
        displayName: decoded.name || (decoded.email ? decoded.email.split('@')[0] : 'کاربر گوگل'),
        avatarUrl: decoded.picture,
      });
      if (user.banned) return null;
      return { user };
    } catch {
      // Fall through to reject
      return null;
    }
  }

  // 2) Otherwise verify as server-issued opaque session token
  if (rawToken.length > 200) return null;
  const tokenHash = hashToken(rawToken);
  const user = await findSessionUser(tokenHash);
  if (!user) return null;
  return { user, tokenHash };
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    await ensureSeeded();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    const resolved = await resolveUserFromToken(token);
    if (!resolved) {
      return res.status(401).json({ error: 'لطفاً ابتدا وارد حساب کاربری خود شوید.' });
    }
    req.authUser = resolved.user;
    req.authTokenHash = resolved.tokenHash;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'خطا در بررسی احراز هویت.' });
  }
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.authUser || req.authUser.role !== 'admin') {
    return res.status(403).json({ error: 'این بخش فقط برای مدیر سرور قابل دسترسی است.' });
  }
  next();
}

// ---------- Real-time WebSocket Hub ----------
interface WsClient {
  ws: WebSocket;
  userId: string | null;
  voiceChannelId: string | null;
  voiceState: Omit<VoiceParticipant, 'userId' | 'channelId'> | null;
  msgTimestamps: number[];
}

const clients = new Set<WsClient>();

function broadcast(payload: Record<string, unknown>, filter?: (c: WsClient) => boolean) {
  const encoded = JSON.stringify(payload);
  for (const client of clients) {
    if (!client.userId || client.ws.readyState !== WebSocket.OPEN) continue;
    if (filter && !filter(client)) continue;
    client.ws.send(encoded);
  }
}

function getOnlineUserIds(): string[] {
  const ids = new Set<string>();
  for (const c of clients) {
    if (c.userId) ids.add(c.userId);
  }
  return Array.from(ids);
}

function getVoiceParticipantsList(): VoiceParticipant[] {
  const list: VoiceParticipant[] = [];
  for (const c of clients) {
    if (c.userId && c.voiceChannelId && c.voiceState) {
      list.push({
        userId: c.userId,
        channelId: c.voiceChannelId,
        ...c.voiceState,
      });
    }
  }
  return list;
}

function broadcastPresence() {
  broadcast({
    type: 'presence',
    onlineUserIds: getOnlineUserIds(),
    voiceParticipants: getVoiceParticipantsList(),
  });
}

async function canUserIdAccessChannel(userId: string, channelId: string): Promise<boolean> {
  const [user, channel] = await Promise.all([getUserById(userId), getChannelById(channelId)]);
  if (!user || !channel) return false;
  return canAccessChannel(user, channel);
}

async function broadcastToChannel(channelId: string, payload: Record<string, unknown>) {
  const channel = await getChannelById(channelId);
  if (!channel) return;
  const targets: WsClient[] = [];
  for (const c of clients) {
    if (!c.userId || c.ws.readyState !== WebSocket.OPEN) continue;
    if (!channel.isPrivate && !channel.premiumOnly) {
      targets.push(c);
    } else if (await canUserIdAccessChannel(c.userId, channelId)) {
      targets.push(c);
    }
  }
  const encoded = JSON.stringify(payload);
  for (const t of targets) {
    t.ws.send(encoded);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);

  // Raw body parser MUST run before express.json() for AbanGateway HMAC-SHA256 verification
  app.post(
    '/api/payments/webhook/abangateway',
    express.raw({ type: 'application/json', limit: '256kb' }),
    async (req: Request, res: Response) => {
      try {
        await ensureSeeded();
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
        const signature =
          (req.headers['x-webhook-signature'] as string | undefined) ||
          (req.headers['x-abangateway-signature'] as string | undefined);

        const secret = process.env.ABANGATEWAY_WEBHOOK_SECRET?.trim() || '';
        if (!secret) {
          return res.status(503).json({ error: 'ABANGATEWAY_WEBHOOK_SECRET تنظیم نشده است.' });
        }
        if (!verifyAbanWebhookSignature(rawBody, signature)) {
          return res.status(401).json({ error: 'امضای وب‌هوک نامعتبر است.' });
        }

        let payload: Record<string, any>;
        try {
          payload = JSON.parse(rawBody.toString('utf8'));
        } catch {
          return res.status(400).json({ error: 'بدنه JSON نامعتبر است.' });
        }

        const data = payload.data || payload.invoice || payload;
        const orderId = sanitizeText(String(data.order_id || ''), 80);
        const invoiceId = sanitizeText(String(data.id || data.invoice_id || ''), 80);
        const event = sanitizeText(String(payload.event || data.status || ''), 60);

        const matchingByOrder = orderId
          ? await db.select().from(transactions).where(eq(transactions.orderId, orderId)).limit(1)
          : [];
        const matchingByInvoice =
          matchingByOrder.length === 0 && invoiceId
            ? await db.select().from(transactions).where(eq(transactions.invoiceId, invoiceId)).limit(1)
            : [];
        const tx = matchingByOrder[0] || matchingByInvoice[0];
        if (!tx) {
          return res.status(404).json({ error: 'تراکنش یافت نشد.' });
        }

        if (tx.status === 'paid') {
          return res.status(200).json({ ok: true, status: 'already_verified' });
        }

        const isPaidEvent =
          event === 'invoice.paid' || event === 'paid' || event === 'already_verified' || data.status === 'paid';
        if (!isPaidEvent) {
          return res.status(200).json({ ok: true, received: event });
        }

        if (tx.invoiceId && process.env.ABANGATEWAY_API_KEY?.trim()) {
          const remote = await fetchAbanInvoice(tx.invoiceId);
          if (remote && remote.status && remote.status !== 'paid' && remote.status !== 'already_verified') {
            return res.status(202).json({ ok: false, status: remote.status });
          }
          const paidRial = Number(remote?.payable_rial ?? data.payable_rial ?? tx.payableRial);
          if (Number.isFinite(paidRial) && paidRial < tx.payableRial) {
            await db
              .update(transactions)
              .set({ note: 'مبلغ واریزی کمتر از payable_rial بوده و نیازمند بررسی دستی است.' })
              .where(eq(transactions.id, tx.id));
            return res.status(202).json({ ok: false, status: 'partially_paid' });
          }
        }

        await db
          .update(transactions)
          .set({
            status: 'paid',
            verifiedAt: new Date(),
            gatewayRef: invoiceId || tx.gatewayRef,
            note: 'تراکنش از طریق وب‌هوک امضاشده آبان گیت‌وی تایید شد.',
          })
          .where(eq(transactions.id, tx.id));

        const owner = await getUserById(tx.userId);
        const planRows = await db.select().from(plans).where(eq(plans.id, tx.planId)).limit(1);
        const plan = planRows[0];
        if (owner && plan) {
          const updatedOwner = await activatePlanForUser(owner, plan);
          await addAudit(owner.id, owner.displayName, 'تایید وب‌هوک آبان گیت‌وی', tx.orderId, `اشتراک ${plan.name} فعال شد.`);
          broadcast({
            type: 'subscription-updated',
            userId: owner.id,
            planId: plan.id,
            planExpiresAt: updatedOwner.planExpiresAt?.toISOString() ?? null,
          });
        }
        return res.status(200).json({ ok: true, status: 'verified' });
      } catch (err) {
        console.error('Webhook error:', err);
        return res.status(500).json({ error: 'خطا در پردازش وب‌هوک.' });
      }
    }
  );

  app.use(express.json({ limit: '512kb' }));

  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 25, keyPrefix: 'auth' });
  const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 180, keyPrefix: 'api' });
  app.use('/api', apiLimiter);

  // ---------- Health & Public Bootstrap ----------
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  app.get('/api/bootstrap', async (_req, res) => {
    try {
      await ensureSeeded();
      const stats = await getBootstrapStats();
      res.json(stats);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای پایگاه داده.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/plans', async (_req, res) => {
    try {
      await ensureSeeded();
      const activePlans = await getActivePlans();
      res.json({ plans: activePlans });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای پایگاه داده.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------- Auth Routes (Firebase Google Auth + Email/Password) ----------
  app.post('/api/auth/firebase', authLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
      if (!idToken) return res.status(400).json({ error: 'توکن گوگل ارسال نشده است.' });

      const decoded = await adminAuth.verifyIdToken(idToken);
      const email = decoded.email || `${decoded.uid}@firebase.local`;
      const user = await upsertFirebaseUser({
        uid: decoded.uid,
        email,
        displayName: decoded.name || email.split('@')[0] || 'کاربر گوگل',
        avatarUrl: decoded.picture,
      });
      if (user.banned) {
        return res.status(403).json({ error: 'دسترسی این حساب کاربری مسدود شده است.' });
      }

      const token = await createSessionForUser(user, req.headers['user-agent'] || '');
      await addAudit(user.id, user.displayName, 'ورود با گوگل', user.email, 'نشست امن جدید با Firebase Auth ایجاد شد.');
      res.json({ token, user: toSafeUser(user), isPremium: isUserPremium(user) });
    } catch (err) {
      console.error('Firebase auth error:', err);
      res.status(401).json({ error: 'تایید حساب گوگل ناموفق بود.' });
    }
  });

  app.post('/api/auth/claim-admin', authLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      if ((await hasAdmin()) || hasEnvAdmin()) {
        return res.status(403).json({ error: 'حساب مدیر قبلاً تنظیم شده است و امکان بازنشانی وجود ندارد.' });
      }
      const email = sanitizeText(req.body?.email, 160).toLowerCase();
      const displayName = sanitizeText(req.body?.displayName, 48) || 'مدیر سرور';
      const rawUsername = sanitizeText(req.body?.username, 32).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!isValidEmail(email)) return res.status(400).json({ error: 'ایمیل معتبر نیست.' });
      if (!isValidUsername(rawUsername)) {
        return res.status(400).json({ error: 'نام کاربری باید بین ۳ تا ۳۲ کاراکتر انگلیسی، عدد، نقطه یا خط تیره باشد.' });
      }
      if (password.length < 8) return res.status(400).json({ error: 'رمز عبور باید حداقل ۸ کاراکتر باشد.' });

      const inserted = await db
        .insert(users)
        .values({
          id: safeId('usr'),
          username: rawUsername,
          displayName,
          email,
          passwordHash: hashPassword(password),
          role: 'admin',
          bio: 'مدیر ارشد سرور پژواک',
          status: 'online',
          banned: false,
          planId: 'plan_team',
          planExpiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
          preferences: DEFAULT_PREFERENCES,
        })
        .returning();

      const newUser = inserted[0];
      await addAudit(newUser.id, newUser.displayName, 'راه‌اندازی اولیه مدیر', newUser.email, 'اولین حساب مدیر سرور ثبت شد.');
      const token = await createSessionForUser(newUser, req.headers['user-agent'] || '');
      res.status(201).json({ token, user: toSafeUser(newUser) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ثبت حساب مدیر ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/register', authLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const email = sanitizeText(req.body?.email, 160).toLowerCase();
      const displayName = sanitizeText(req.body?.displayName, 48);
      const username = sanitizeText(req.body?.username, 32).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!isValidEmail(email)) return res.status(400).json({ error: 'ایمیل وارد شده معتبر نیست.' });
      if (displayName.length < 2) return res.status(400).json({ error: 'نام نمایشی باید حداقل ۲ کاراکتر باشد.' });
      if (!isValidUsername(username)) {
        return res.status(400).json({ error: 'نام کاربری باید بین ۳ تا ۳۲ کاراکتر انگلیسی یا عدد باشد.' });
      }
      if (password.length < 8) return res.status(400).json({ error: 'رمز عبور باید حداقل ۸ کاراکتر باشد.' });

      const existingEmail = await getUserByIdentifier(email);
      const existingUsername = await getUserByIdentifier(username);
      if (existingEmail || existingUsername) {
        return res.status(409).json({ error: 'این ایمیل یا نام کاربری قبلاً ثبت شده است.' });
      }

      const inserted = await db
        .insert(users)
        .values({
          id: safeId('usr'),
          username,
          displayName,
          email,
          passwordHash: hashPassword(password),
          role: 'user',
          bio: '',
          status: 'online',
          banned: false,
          planId: 'plan_free',
          planExpiresAt: null,
          preferences: DEFAULT_PREFERENCES,
        })
        .returning();

      const newUser = inserted[0];
      await addAudit(newUser.id, newUser.displayName, 'ثبت‌نام کاربر', newUser.username, 'حساب کاربری جدید ایجاد شد.');
      const token = await createSessionForUser(newUser, req.headers['user-agent'] || '');
      res.status(201).json({ token, user: toSafeUser(newUser) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ثبت‌نام ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/login', authLimiter, async (req, res) => {
    try {
      await ensureSeeded();
      const identifier = sanitizeText(req.body?.identifier, 160).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!identifier || !password) {
        return res.status(400).json({ error: 'ایمیل/نام کاربری و رمز عبور الزامی است.' });
      }

      const user = await getUserByIdentifier(identifier);
      if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({ error: 'اطلاعات ورود نادرست است.' });
      }
      if (user.banned) {
        return res.status(403).json({ error: 'دسترسی این حساب کاربری مسدود شده است.' });
      }

      const token = await createSessionForUser(user, req.headers['user-agent'] || '');
      await addAudit(user.id, user.displayName, 'ورود به سیستم', user.username, 'نشست امن جدید ایجاد شد.');
      res.json({ token, user: toSafeUser(user) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در ورود به سیستم.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.authTokenHash) {
        await deleteSession(req.authTokenHash);
      }
      res.json({ ok: true });
    } catch {
      res.json({ ok: true });
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const userSessions = await db.select().from(sessions).where(eq(sessions.userId, user.id));
      res.json({
        user: toSafeUser(user),
        isPremium: isUserPremium(user),
        activeSessions: userSessions.map((s) => ({
          createdAt: s.createdAt.toISOString(),
          expiresAt: s.expiresAt.toISOString(),
          userAgent: s.userAgent,
          isCurrent: s.tokenHash === req.authTokenHash,
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای پایگاه داده.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/users/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      let displayName = user.displayName;
      let bio = user.bio;
      let status: UserStatus = user.status;
      const nextPrefs = { ...DEFAULT_PREFERENCES, ...user.preferences };

      if (req.body?.displayName !== undefined) {
        const name = sanitizeText(req.body.displayName, 48);
        if (name.length >= 2) displayName = name;
      }
      if (req.body?.bio !== undefined) bio = sanitizeText(req.body.bio, 220);
      if (req.body?.status && ['online', 'idle', 'dnd', 'invisible'].includes(req.body.status)) {
        status = req.body.status as UserStatus;
      }
      if (req.body?.preferences && typeof req.body.preferences === 'object') {
        const p = req.body.preferences as Record<string, any>;
        if (p.theme === 'dark' || p.theme === 'light') nextPrefs.theme = p.theme;
        if (['emerald', 'jade', 'forest', 'mint'].includes(p.accent)) nextPrefs.accent = p.accent as AccentTheme;
        if (p.density === 'cozy' || p.density === 'compact') nextPrefs.density = p.density;
        if (['off', 'standard', 'advanced', 'studio'].includes(p.noiseCancellation)) {
          if (p.noiseCancellation === 'studio' && !isUserPremium(user)) {
            return res.status(403).json({ error: 'حالت نویز کنسلینگ استودیویی ویژه اشتراک پرو است.' });
          }
          nextPrefs.noiseCancellation = p.noiseCancellation as NoiseCancellationMode;
        }
        if (typeof p.echoCancellation === 'boolean') nextPrefs.echoCancellation = p.echoCancellation;
        if (typeof p.autoGainControl === 'boolean') nextPrefs.autoGainControl = p.autoGainControl;
        if (typeof p.pushToTalk === 'boolean') nextPrefs.pushToTalk = p.pushToTalk;
        if (typeof p.twoFactorHint === 'boolean') nextPrefs.twoFactorHint = p.twoFactorHint;
        if (typeof p.micSensitivity === 'number') {
          nextPrefs.micSensitivity = Math.max(0, Math.min(100, Math.round(p.micSensitivity)));
        }
        if (typeof p.inputVolume === 'number') {
          nextPrefs.inputVolume = Math.max(0, Math.min(150, Math.round(p.inputVolume)));
        }
        if (typeof p.outputVolume === 'number') {
          nextPrefs.outputVolume = Math.max(0, Math.min(150, Math.round(p.outputVolume)));
        }
        if (typeof p.inputDeviceId === 'string') {
          nextPrefs.inputDeviceId = sanitizeText(p.inputDeviceId, 160) || 'default';
        }
        if (typeof p.outputDeviceId === 'string') {
          nextPrefs.outputDeviceId = sanitizeText(p.outputDeviceId, 160) || 'default';
        }
      }

      const updated = await db
        .update(users)
        .set({ displayName, bio, status, preferences: nextPrefs })
        .where(eq(users.id, user.id))
        .returning();

      const u = updated[0];
      broadcast({
        type: 'member-updated',
        user: {
          id: u.id,
          displayName: u.displayName,
          status: u.status,
          avatarUrl: u.avatarUrl,
          bio: u.bio,
          role: u.role,
          premium: isUserPremium(u),
        },
      });
      res.json({ user: toSafeUser(u), isPremium: isUserPremium(u) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ذخیره تنظیمات ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/users/me/revoke-other-sessions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const all = await db.select().from(sessions).where(eq(sessions.userId, user.id));
      for (const s of all) {
        if (s.tokenHash !== req.authTokenHash) {
          await deleteSession(s.tokenHash);
        }
      }
      await addAudit(user.id, user.displayName, 'خروج از سایر نشست‌ها', user.username, 'سایر توکن‌های فعال کاربر باطل شدند.');
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای پایگاه داده.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/users/directory', requireAuth, async (_req: AuthedRequest, res) => {
    try {
      const allUsers = await db.select().from(users);
      res.json({
        members: allUsers.map((u) => ({
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          role: u.role,
          avatarUrl: u.avatarUrl ?? undefined,
          bio: u.bio,
          status: u.status,
          premium: isUserPremium(u),
        })),
        onlineUserIds: getOnlineUserIds(),
        voiceParticipants: getVoiceParticipantsList(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای پایگاه داده.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------- Workspace: Servers & Channels ----------
  app.get('/api/workspace', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const [serverList, allCh, activePlans] = await Promise.all([
        getAllServers(),
        getAllChannels(),
        getActivePlans(),
      ]);
      const visibleChannels = allCh
        .filter((ch) => {
          if (user.role === 'admin') return true;
          if (!ch.isPrivate) return true;
          const allowed = Array.isArray(ch.allowedUserIds) ? ch.allowedUserIds : [];
          return ch.createdBy === user.id || allowed.includes(user.id);
        })
        .map(toChannel);

      res.json({
        servers: serverList,
        channels: visibleChannels,
        plans: activePlans,
        voiceParticipants: getVoiceParticipantsList(),
        onlineUserIds: getOnlineUserIds(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای پایگاه داده.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/channels', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const name = sanitizeText(req.body?.name, 40).replace(/\s+/g, '-');
      const topic = sanitizeText(req.body?.topic, 140);
      const type: ChannelType = ['text', 'voice', 'video'].includes(req.body?.type) ? req.body.type : 'text';
      const isPrivate = Boolean(req.body?.isPrivate);
      const premiumOnly = Boolean(req.body?.premiumOnly && user.role === 'admin');
      const rawAllowed = Array.isArray(req.body?.allowedUserIds) ? (req.body.allowedUserIds as unknown[]) : [];

      if (name.length < 2) {
        return res.status(400).json({ error: 'نام چنل باید حداقل ۲ کاراکتر باشد.' });
      }

      const [allUsers, allCh, activePlans, serverList] = await Promise.all([
        db.select({ id: users.id }).from(users),
        getAllChannels(),
        getAllPlans(),
        getAllServers(),
      ]);
      const validIdsSet = new Set(allUsers.map((u) => u.id));
      const allowedUserIds = Array.from(
        new Set([user.id, ...rawAllowed.filter((id): id is string => typeof id === 'string' && validIdsSet.has(id))])
      ).slice(0, 50);

      if (isPrivate && user.role !== 'admin') {
        const userPlan = activePlans.find((p) => p.id === user.planId) || activePlans[0];
        const maxPrivate = isUserPremium(user) ? userPlan?.features.maxPrivateChannels ?? 25 : 2;
        const ownedPrivate = allCh.filter((c) => c.isPrivate && c.createdBy === user.id).length;
        if (ownedPrivate >= maxPrivate) {
          return res.status(403).json({
            error: `شما به سقف ساخت چنل خصوصی (${maxPrivate} چنل) رسیده‌اید. برای ساخت چنل بیشتر اشتراک پرو تهیه کنید.`,
          });
        }
      }

      const inserted = await db
        .insert(channels)
        .values({
          id: safeId('ch'),
          serverId: serverList[0]?.id || 'srv_pazhvak_main',
          name,
          topic,
          type,
          isPrivate,
          isLocked: false,
          allowedUserIds: isPrivate ? allowedUserIds : [],
          premiumOnly,
          bitrateKbps: type === 'voice' || type === 'video' ? (premiumOnly ? 192 : 96) : 64,
          createdBy: user.id,
        })
        .returning();

      const ch = toChannel(inserted[0]);
      await addAudit(user.id, user.displayName, 'ساخت چنل جدید', ch.name, isPrivate ? 'چنل خصوصی ساخته شد.' : 'چنل عمومی ساخته شد.');
      await broadcastToChannel(ch.id, { type: 'channel-created', channel: ch });
      res.status(201).json({ channel: ch });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ساخت چنل ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/channels/:channelId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const channel = await getChannelById(req.params.channelId);
      if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });

      const isAdmin = user.role === 'admin';
      const isCreator = channel.createdBy === user.id;
      if (!isAdmin && !isCreator) {
        return res.status(403).json({ error: 'اجازه ویرایش این چنل را ندارید.' });
      }

      let name = channel.name;
      let topic = channel.topic;
      let isPrivate = channel.isPrivate;
      let allowedUserIds = Array.isArray(channel.allowedUserIds) ? [...channel.allowedUserIds] : [];
      let isLocked = channel.isLocked;
      let premiumOnly = channel.premiumOnly;

      if (typeof req.body?.name === 'string') {
        const cleaned = sanitizeText(req.body.name, 40).replace(/\s+/g, '-');
        if (cleaned.length >= 2) name = cleaned;
      }
      if (typeof req.body?.topic === 'string') topic = sanitizeText(req.body.topic, 140);
      if (typeof req.body?.isPrivate === 'boolean') {
        isPrivate = req.body.isPrivate;
        if (isPrivate && !allowedUserIds.includes(user.id)) allowedUserIds.push(user.id);
      }
      if (Array.isArray(req.body?.allowedUserIds)) {
        const allUsers = await db.select({ id: users.id }).from(users);
        const validSet = new Set(allUsers.map((u) => u.id));
        const validIds = (req.body.allowedUserIds as unknown[]).filter(
          (id): id is string => typeof id === 'string' && validSet.has(id)
        );
        allowedUserIds = Array.from(new Set(validIds)).slice(0, 50);
      }
      if (isAdmin && typeof req.body?.isLocked === 'boolean') {
        isLocked = req.body.isLocked;
        await addAudit(
          user.id,
          user.displayName,
          isLocked ? 'بستن و قفل کردن چنل' : 'بازگشایی چنل',
          name,
          isLocked ? 'چنل توسط مدیر بسته شد.' : 'چنل دوباره فعال شد.'
        );
        if (isLocked) {
          for (const c of clients) {
            if (c.voiceChannelId === channel.id) {
              c.voiceChannelId = null;
              c.voiceState = null;
              if (c.ws.readyState === WebSocket.OPEN) {
                c.ws.send(JSON.stringify({ type: 'voice-kicked', channelId: channel.id, reason: 'این چنل توسط مدیر بسته شد.' }));
              }
            }
          }
          broadcastPresence();
        }
      }
      if (isAdmin && typeof req.body?.premiumOnly === 'boolean') {
        premiumOnly = req.body.premiumOnly;
      }

      const updated = await db
        .update(channels)
        .set({ name, topic, isPrivate, allowedUserIds, isLocked, premiumOnly })
        .where(eq(channels.id, channel.id))
        .returning();

      const ch = toChannel(updated[0]);
      broadcast({ type: 'channel-updated', channel: ch });
      res.json({ channel: ch });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ویرایش چنل ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/channels/:channelId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const channel = await getChannelById(req.params.channelId);
      if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });
      if (user.role !== 'admin' && channel.createdBy !== user.id) {
        return res.status(403).json({ error: 'اجازه حذف این چنل را ندارید.' });
      }
      await db.delete(channels).where(eq(channels.id, channel.id));
      await addAudit(user.id, user.displayName, 'حذف چنل', channel.name, 'چنل و پیام‌های آن حذف شدند.');
      broadcast({ type: 'channel-deleted', channelId: channel.id });
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حذف چنل ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------- Messages ----------
  app.get('/api/channels/:channelId/messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const channel = await getChannelById(req.params.channelId);
      if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });
      if (!canAccessChannel(user, channel)) {
        return res.status(403).json({ error: channel.premiumOnly ? 'این چنل ویژه اعضای پرو است.' : 'شما به این چنل خصوصی دسترسی ندارید.' });
      }

      const q = sanitizeText(req.query.q, 80).toLowerCase();
      const rows = await db
        .select()
        .from(messages)
        .where(eq(messages.channelId, channel.id))
        .orderBy(desc(messages.createdAt))
        .limit(150);

      let list = rows.reverse().map(toMessage);
      if (q) {
        list = list.filter((m) => m.content.toLowerCase().includes(q) || m.authorName.toLowerCase().includes(q));
      }
      res.json({ messages: list });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'دریافت پیام‌ها ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/channels/:channelId/messages', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const channel = await getChannelById(req.params.channelId);
      if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });
      if (!canAccessChannel(user, channel)) {
        return res.status(403).json({ error: 'دسترسی به این چنل ندارید.' });
      }
      if (channel.isLocked && user.role !== 'admin') {
        return res.status(403).json({ error: 'این چنل توسط مدیر بسته شده است و امکان ارسال پیام وجود ندارد.' });
      }

      const content = sanitizeText(req.body?.content, 2000);
      if (!content) return res.status(400).json({ error: 'متن پیام نمی‌تواند خالی باشد.' });

      let replyToId: string | null = null;
      let replyToSnippet: string | null = null;
      let replyToAuthor: string | null = null;
      if (typeof req.body?.replyToId === 'string') {
        const targetRows = await db.select().from(messages).where(eq(messages.id, req.body.replyToId)).limit(1);
        const target = targetRows[0];
        if (target && target.channelId === channel.id) {
          replyToId = target.id;
          replyToAuthor = target.authorName;
          replyToSnippet = target.content.slice(0, 70);
        }
      }

      const inserted = await db
        .insert(messages)
        .values({
          id: safeId('msg'),
          channelId: channel.id,
          authorId: user.id,
          authorName: user.displayName,
          authorRole: user.role,
          authorAvatar: user.avatarUrl ?? null,
          authorPremium: isUserPremium(user),
          content,
          replyToId,
          replyToSnippet,
          replyToAuthor,
          reactions: [],
          pinned: false,
        })
        .returning();

      const msg = toMessage(inserted[0]);
      await broadcastToChannel(channel.id, { type: 'message-created', message: msg });
      res.status(201).json({ message: msg });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ارسال پیام ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/messages/:messageId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const rows = await db.select().from(messages).where(eq(messages.id, req.params.messageId)).limit(1);
      const msg = rows[0];
      if (!msg) return res.status(404).json({ error: 'پیام یافت نشد.' });

      if (typeof req.body?.pinned === 'boolean' && user.role === 'admin') {
        const updated = await db
          .update(messages)
          .set({ pinned: req.body.pinned })
          .where(eq(messages.id, msg.id))
          .returning();
        const mapped = toMessage(updated[0]);
        broadcast({ type: 'message-updated', message: mapped });
        return res.json({ message: mapped });
      }

      if (msg.authorId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'فقط نویسنده یا مدیر می‌تواند این پیام را ویرایش کند.' });
      }
      const content = sanitizeText(req.body?.content, 2000);
      if (!content) return res.status(400).json({ error: 'متن پیام خالی است.' });

      const updated = await db
        .update(messages)
        .set({ content, editedAt: new Date() })
        .where(eq(messages.id, msg.id))
        .returning();
      const mapped = toMessage(updated[0]);
      broadcast({ type: 'message-updated', message: mapped });
      res.json({ message: mapped });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ویرایش پیام ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/messages/:messageId/react', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const rows = await db.select().from(messages).where(eq(messages.id, req.params.messageId)).limit(1);
      const msg = rows[0];
      if (!msg) return res.status(404).json({ error: 'پیام یافت نشد.' });
      if (!(await canUserIdAccessChannel(user.id, msg.channelId))) {
        return res.status(403).json({ error: 'دسترسی ندارید.' });
      }

      const emoji = sanitizeText(req.body?.emoji, 12);
      if (!emoji) return res.status(400).json({ error: 'واکنش نامعتبر است.' });

      const reactions = Array.isArray(msg.reactions) ? msg.reactions.map((r) => ({ ...r, userIds: [...r.userIds] })) : [];
      const existing = reactions.find((r) => r.emoji === emoji);
      let nextReactions = reactions;
      if (!existing) {
        nextReactions.push({ emoji, userIds: [user.id] });
      } else if (existing.userIds.includes(user.id)) {
        existing.userIds = existing.userIds.filter((id) => id !== user.id);
        if (existing.userIds.length === 0) {
          nextReactions = reactions.filter((r) => r.emoji !== emoji);
        }
      } else {
        existing.userIds.push(user.id);
      }

      const updated = await db
        .update(messages)
        .set({ reactions: nextReactions })
        .where(eq(messages.id, msg.id))
        .returning();
      const mapped = toMessage(updated[0]);
      broadcast({ type: 'message-updated', message: mapped });
      res.json({ message: mapped });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ثبت واکنش ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/messages/:messageId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const rows = await db.select().from(messages).where(eq(messages.id, req.params.messageId)).limit(1);
      const msg = rows[0];
      if (!msg) return res.status(404).json({ error: 'پیام یافت نشد.' });
      if (msg.authorId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'اجازه حذف این پیام را ندارید.' });
      }
      await db.delete(messages).where(eq(messages.id, msg.id));
      broadcast({ type: 'message-deleted', messageId: msg.id, channelId: msg.channelId });
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حذف پیام ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------- Payments (AbanGateway, ZarinPal v4, Zibal v1) ----------
  app.get('/api/payments/gateways', (req, res) => {
    res.json({ gateways: getGatewayStatuses(resolveBaseUrl(req)) });
  });

  app.get('/api/payments/my-transactions', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const rows = await db
        .select()
        .from(transactions)
        .where(eq(transactions.userId, req.authUser!.id))
        .orderBy(desc(transactions.createdAt))
        .limit(50);
      res.json({ transactions: rows.map(toTransaction) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای پایگاه داده.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/payments/create', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const planId = sanitizeText(req.body?.planId, 60);
      const gateway = sanitizeText(req.body?.gateway, 30) as PaymentGatewayId;

      if (!['abangateway', 'zarinpal', 'zibal'].includes(gateway)) {
        return res.status(400).json({ error: 'درگاه پرداخت انتخاب‌شده معتبر نیست.' });
      }

      const planRows = await db.select().from(plans).where(eq(plans.id, planId)).limit(1);
      const plan = planRows[0];
      if (!plan || !plan.active || plan.priceToman <= 0) {
        return res.status(400).json({ error: 'پلن انتخاب‌شده قابل پرداخت نیست.' });
      }

      const orderId = `PZV-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}`;
      const txId = safeId('tx');
      const amountRial = Math.round(plan.priceToman * 10);

      const baseTx = {
        id: txId,
        orderId,
        userId: user.id,
        userDisplayName: user.displayName,
        planId: plan.id,
        planName: plan.name,
        gateway,
        amountToman: plan.priceToman,
        amountRial,
        payableRial: amountRial,
        status: 'pending' as const,
        mode: 'sandbox' as const,
        createdAt: new Date().toISOString(),
      };

      const result = await initiateGatewayPayment({
        gateway,
        transaction: baseTx,
        userEmail: user.email,
        baseUrl: resolveBaseUrl(req),
      });

      const inserted = await db
        .insert(transactions)
        .values({
          id: txId,
          orderId,
          userId: user.id,
          userDisplayName: user.displayName,
          planId: plan.id,
          planName: plan.name,
          gateway,
          amountToman: plan.priceToman,
          amountRial,
          payableRial: result.payableRial,
          status: 'pending',
          mode: result.mode,
          gatewayRef: result.gatewayRef,
          invoiceId: result.invoiceId,
          paymentUrl: result.paymentUrl,
          note: result.note,
        })
        .returning();

      await addAudit(user.id, user.displayName, 'ایجاد تراکنش پرداخت', orderId, `درگاه: ${gateway} | مبلغ: ${plan.priceToman} تومان`);
      res.status(201).json({ transaction: toTransaction(inserted[0]) });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در برقراری ارتباط با درگاه پرداخت.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/payments/sandbox-confirm', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const txId = sanitizeText(req.body?.transactionId, 80);
      const rows = await db.select().from(transactions).where(eq(transactions.id, txId)).limit(1);
      const tx = rows[0];
      if (!tx) return res.status(404).json({ error: 'تراکنش یافت نشد.' });
      if (tx.userId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'اجازه دسترسی به این تراکنش را ندارید.' });
      }
      if (tx.status === 'paid') {
        return res.json({ transaction: toTransaction(tx), user: toSafeUser(user), status: 'already_verified' });
      }
      if (tx.mode !== 'sandbox') {
        return res.status(403).json({ error: 'تایید دستی برای تراکنش‌های واقعی (Live) مجاز نیست.' });
      }

      if (tx.gateway === 'abangateway' && tx.invoiceId && process.env.ABANGATEWAY_API_KEY?.trim().startsWith('ag_test_')) {
        const sim = await simulateAbanTestPayment(tx.invoiceId);
        if (!sim.ok) return res.status(502).json({ error: sim.message });
      }

      const updatedTx = await db
        .update(transactions)
        .set({
          status: 'paid',
          verifiedAt: new Date(),
          note: 'پرداخت آزمایشی (Sandbox) تایید و اشتراک کاربر فعال شد.',
        })
        .where(eq(transactions.id, tx.id))
        .returning();

      const owner = await getUserById(tx.userId);
      const planRows = await db.select().from(plans).where(eq(plans.id, tx.planId)).limit(1);
      let safeOwner = toSafeUser(user);
      if (owner && planRows[0]) {
        const updatedOwner = await activatePlanForUser(owner, planRows[0]);
        safeOwner = toSafeUser(updatedOwner);
        await addAudit(owner.id, owner.displayName, 'تایید پرداخت آزمایشی', tx.orderId, `اشتراک ${planRows[0].name} فعال شد.`);
        broadcast({
          type: 'subscription-updated',
          userId: owner.id,
          planId: planRows[0].id,
          planExpiresAt: updatedOwner.planExpiresAt?.toISOString() ?? null,
        });
      }

      res.json({ transaction: toTransaction(updatedTx[0]), user: safeOwner, status: 'verified' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تایید تراکنش ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/payments/callback/zarinpal', async (req, res) => {
    try {
      await ensureSeeded();
      const orderId = sanitizeText(req.query.order_id, 80);
      const authority = sanitizeText(req.query.Authority, 120);
      const status = sanitizeText(req.query.Status, 20);
      const rows = orderId
        ? await db.select().from(transactions).where(eq(transactions.orderId, orderId)).limit(1)
        : await db.select().from(transactions).where(eq(transactions.invoiceId, authority)).limit(1);
      const tx = rows[0];
      if (!tx) return res.redirect('/?payment_result=failed&reason=not_found');

      if (status !== 'OK') {
        await db.update(transactions).set({ status: 'failed', note: 'کاربر پرداخت زرین‌پال را لغو کرد.' }).where(eq(transactions.id, tx.id));
        return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
      }

      const result = await verifyZarinpal(tx.amountRial, authority);
      if (!result.ok) {
        await db.update(transactions).set({ status: 'failed', note: result.message }).where(eq(transactions.id, tx.id));
        return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
      }

      if (tx.status !== 'paid') {
        await db
          .update(transactions)
          .set({ status: 'paid', verifiedAt: new Date(), gatewayRef: result.refId || authority, note: result.message })
          .where(eq(transactions.id, tx.id));
        const owner = await getUserById(tx.userId);
        const planRows = await db.select().from(plans).where(eq(plans.id, tx.planId)).limit(1);
        if (owner && planRows[0]) {
          await activatePlanForUser(owner, planRows[0]);
          await addAudit(owner.id, owner.displayName, 'تایید پرداخت زرین‌پال', tx.orderId, `کد رهگیری: ${result.refId || authority}`);
        }
      }
      return res.redirect(`/?payment_result=success&order_id=${encodeURIComponent(tx.orderId)}`);
    } catch {
      return res.redirect('/?payment_result=failed&reason=server_error');
    }
  });

  app.get('/api/payments/callback/zibal', async (req, res) => {
    try {
      await ensureSeeded();
      const orderId = sanitizeText(req.query.order_id, 80);
      const trackId = sanitizeText(req.query.trackId, 60);
      const success = sanitizeText(req.query.success, 10);
      const rows = orderId
        ? await db.select().from(transactions).where(eq(transactions.orderId, orderId)).limit(1)
        : await db.select().from(transactions).where(eq(transactions.invoiceId, trackId)).limit(1);
      const tx = rows[0];
      if (!tx) return res.redirect('/?payment_result=failed&reason=not_found');

      if (success !== '1') {
        await db.update(transactions).set({ status: 'failed', note: 'پرداخت در درگاه زیبال ناموفق یا لغو شد.' }).where(eq(transactions.id, tx.id));
        return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
      }

      const result = await verifyZibal(trackId);
      if (!result.ok) {
        await db.update(transactions).set({ status: 'failed', note: result.message }).where(eq(transactions.id, tx.id));
        return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
      }

      if (tx.status !== 'paid') {
        await db
          .update(transactions)
          .set({ status: 'paid', verifiedAt: new Date(), gatewayRef: result.refId || trackId, note: result.message })
          .where(eq(transactions.id, tx.id));
        const owner = await getUserById(tx.userId);
        const planRows = await db.select().from(plans).where(eq(plans.id, tx.planId)).limit(1);
        if (owner && planRows[0]) {
          await activatePlanForUser(owner, planRows[0]);
          await addAudit(owner.id, owner.displayName, 'تایید پرداخت زیبال', tx.orderId, `کد رهگیری: ${result.refId || trackId}`);
        }
      }
      return res.redirect(`/?payment_result=success&order_id=${encodeURIComponent(tx.orderId)}`);
    } catch {
      return res.redirect('/?payment_result=failed&reason=server_error');
    }
  });

  // ---------- Admin Panel Routes ----------
  app.get('/api/admin/overview', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const [allUsers, allChannels, allPlans, allTx, logs, msgRows] = await Promise.all([
        db.select().from(users),
        getAllChannels(),
        getAllPlans(),
        db.select().from(transactions).orderBy(desc(transactions.createdAt)).limit(100),
        getRecentAuditLogs(100),
        db.select({ id: messages.id }).from(messages),
      ]);

      const paidTxs = allTx.filter((t) => t.status === 'paid');
      const overview: AdminOverview = {
        totalUsers: allUsers.length,
        activePremiumUsers: allUsers.filter((u) => isUserPremium(u)).length,
        totalChannels: allChannels.length,
        lockedChannels: allChannels.filter((c) => c.isLocked).length,
        totalMessages: msgRows.length,
        verifiedRevenueToman: paidTxs.reduce((sum, t) => sum + t.amountToman, 0),
        paidTransactionsCount: paidTxs.length,
        pendingTransactionsCount: allTx.filter((t) => t.status === 'pending').length,
      };

      res.json({
        overview,
        users: allUsers.map(toSafeUser),
        channels: allChannels.map(toChannel),
        plans: allPlans,
        transactions: allTx.map(toTransaction),
        auditLogs: logs,
        gateways: getGatewayStatuses(resolveBaseUrl(req)),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'دریافت اطلاعات مدیریت ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/admin/plans', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const name = sanitizeText(req.body?.name, 50);
      const tagline = sanitizeText(req.body?.tagline, 120);
      const priceToman = Math.max(0, Math.round(Number(req.body?.priceToman || 0)));
      const durationDays = Math.max(1, Math.min(3650, Math.round(Number(req.body?.durationDays || 30))));
      if (name.length < 2) return res.status(400).json({ error: 'نام پلن اشتراک الزامی است.' });

      const f = req.body?.features || {};
      const perks = Array.isArray(req.body?.perks)
        ? (req.body.perks as unknown[]).map((x) => sanitizeText(x, 120)).filter(Boolean).slice(0, 12)
        : [];

      const inserted = await db
        .insert(plans)
        .values({
          id: safeId('plan'),
          name,
          tagline,
          priceToman,
          durationDays,
          active: req.body?.active !== false,
          highlighted: Boolean(req.body?.highlighted),
          features: {
            screenShare1080p60: Boolean(f.screenShare1080p60),
            studioNoiseCancel: Boolean(f.studioNoiseCancel),
            maxPrivateChannels: Math.max(0, Math.min(1000, Math.round(Number(f.maxPrivateChannels ?? 10)))),
            maxUploadMb: Math.max(5, Math.min(2000, Math.round(Number(f.maxUploadMb ?? 50)))),
            voiceBitrateKbps: Math.max(32, Math.min(512, Math.round(Number(f.voiceBitrateKbps ?? 128)))),
            customBadge: Boolean(f.customBadge),
          },
          perks,
        })
        .returning();

      const plan = toPlan(inserted[0]);
      await addAudit(user.id, user.displayName, 'تعریف اشتراک جدید', plan.name, `قیمت: ${plan.priceToman} تومان`);
      broadcast({ type: 'plans-updated', plans: await getActivePlans() });
      res.status(201).json({ plan });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ثبت پلن ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/admin/plans/:planId', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      if (req.params.planId === 'plan_free') {
        return res.status(400).json({ error: 'پلن پایه رایگان قابل حذف نیست.' });
      }
      const deleted = await db.delete(plans).where(eq(plans.id, req.params.planId)).returning();
      if (deleted.length === 0) return res.status(404).json({ error: 'پلن یافت نشد.' });
      await addAudit(user.id, user.displayName, 'حذف اشتراک', deleted[0].name, 'پلن اشتراک حذف شد.');
      broadcast({ type: 'plans-updated', plans: await getActivePlans() });
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حذف پلن ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/admin/users/:userId', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const admin = req.authUser!;
      const target = await getUserById(req.params.userId);
      if (!target) return res.status(404).json({ error: 'کاربر یافت نشد.' });

      let role = target.role;
      let banned = target.banned;
      let planId = target.planId;
      let planExpiresAt = target.planExpiresAt;

      if (req.body?.role === 'admin' || req.body?.role === 'user') {
        if (target.id === admin.id && req.body.role !== 'admin') {
          return res.status(400).json({ error: 'نمی‌توانید نقش مدیر خودتان را لغو کنید.' });
        }
        role = req.body.role;
      }
      if (typeof req.body?.banned === 'boolean') {
        if (target.id === admin.id && req.body.banned) {
          return res.status(400).json({ error: 'امکان مسدود کردن حساب مدیر جاری وجود ندارد.' });
        }
        banned = req.body.banned;
        if (banned) await db.delete(sessions).where(eq(sessions.userId, target.id));
      }
      if (typeof req.body?.grantPlanId === 'string') {
        const planRows = await db.select().from(plans).where(eq(plans.id, req.body.grantPlanId)).limit(1);
        const plan = planRows[0];
        if (plan) {
          if (plan.id === 'plan_free') {
            planId = 'plan_free';
            planExpiresAt = null;
          } else {
            planId = plan.id;
            planExpiresAt = new Date(Date.now() + plan.durationDays * 24 * 60 * 60 * 1000);
          }
        }
      }

      const updated = await db
        .update(users)
        .set({ role, banned, planId, planExpiresAt })
        .where(eq(users.id, target.id))
        .returning();

      await addAudit(admin.id, admin.displayName, 'ویرایش دسترسی کاربر', target.username, `نقش: ${role} | مسدود: ${banned ? 'بله' : 'خیر'}`);
      res.json({ user: toSafeUser(updated[0]) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ویرایش کاربر ناموفق بود.';
      res.status(500).json({ error: msg });
    }
  });

  // ---------- Vite / Static Serving ----------
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) return res.sendFile(indexFile);
      next();
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'خطای داخلی سرور رخ داد.' });
  });

  const server = http.createServer(app);

  // ---------- WebSocket Server for Real-time Chat & WebRTC Signaling ----------
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const client: WsClient = {
      ws,
      userId: null,
      voiceChannelId: null,
      voiceState: null,
      msgTimestamps: [],
    };
    clients.add(client);

    ws.on('message', async (raw) => {
      const now = Date.now();
      client.msgTimestamps = client.msgTimestamps.filter((t) => now - t < 5000);
      if (client.msgTimestamps.length > 40) return;
      client.msgTimestamps.push(now);

      let data: Record<string, any>;
      try {
        data = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }

      if (data.type === 'auth') {
        try {
          await ensureSeeded();
          const resolved = await resolveUserFromToken(typeof data.token === 'string' ? data.token : undefined);
          if (!resolved) {
            ws.send(JSON.stringify({ type: 'auth-error', error: 'نشست نامعتبر است.' }));
            return;
          }
          client.userId = resolved.user.id;
          ws.send(JSON.stringify({ type: 'auth-ok', userId: resolved.user.id }));
          broadcastPresence();
        } catch {
          ws.send(JSON.stringify({ type: 'auth-error', error: 'خطای احراز هویت.' }));
        }
        return;
      }

      if (!client.userId) return;
      const user = await getUserById(client.userId);
      if (!user || user.banned) return;

      if (data.type === 'typing' && typeof data.channelId === 'string') {
        if (!(await canUserIdAccessChannel(user.id, data.channelId))) return;
        broadcast(
          { type: 'typing', channelId: data.channelId, userId: user.id, displayName: user.displayName },
          (c) => c.userId !== user.id
        );
        return;
      }

      if (data.type === 'voice-join' && typeof data.channelId === 'string') {
        const channel = await getChannelById(data.channelId);
        if (!channel || !canAccessChannel(user, channel)) {
          ws.send(JSON.stringify({ type: 'voice-error', error: 'شما اجازه ورود به این اتاق صوتی را ندارید.' }));
          return;
        }
        if (channel.isLocked && user.role !== 'admin') {
          ws.send(JSON.stringify({ type: 'voice-error', error: 'این اتاق توسط مدیر بسته شده است.' }));
          return;
        }
        client.voiceChannelId = channel.id;
        client.voiceState = {
          displayName: user.displayName,
          avatarUrl: user.avatarUrl ?? undefined,
          premium: isUserPremium(user),
          muted: Boolean(data.muted),
          deafened: Boolean(data.deafened),
          videoOn: Boolean(data.videoOn),
          screenSharing: Boolean(data.screenSharing),
        };
        broadcastPresence();
        return;
      }

      if (data.type === 'voice-state' && client.voiceChannelId && client.voiceState) {
        client.voiceState = {
          ...client.voiceState,
          muted: Boolean(data.muted),
          deafened: Boolean(data.deafened),
          videoOn: Boolean(data.videoOn),
          screenSharing: Boolean(data.screenSharing),
        };
        broadcastPresence();
        return;
      }

      if (data.type === 'voice-leave') {
        const prevChannel = client.voiceChannelId;
        client.voiceChannelId = null;
        client.voiceState = null;
        if (prevChannel) {
          broadcast(
            { type: 'webrtc-peer-left', userId: user.id, channelId: prevChannel },
            (c) => c.voiceChannelId === prevChannel && c.userId !== user.id
          );
        }
        broadcastPresence();
        return;
      }

      if (
        (data.type === 'webrtc-offer' || data.type === 'webrtc-answer' || data.type === 'webrtc-ice') &&
        typeof data.targetUserId === 'string' &&
        client.voiceChannelId
      ) {
        broadcast(
          {
            type: data.type,
            fromUserId: user.id,
            channelId: client.voiceChannelId,
            payload: data.payload,
          },
          (c) => c.userId === data.targetUserId && c.voiceChannelId === client.voiceChannelId
        );
      }
    });

    ws.on('close', () => {
      const prevChannel = client.voiceChannelId;
      const prevUserId = client.userId;
      clients.delete(client);
      if (prevUserId && prevChannel) {
        broadcast(
          { type: 'webrtc-peer-left', userId: prevUserId, channelId: prevChannel },
          (c) => c.voiceChannelId === prevChannel
        );
      }
      broadcastPresence();
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`پژواک روی پورت ${PORT} اجرا شد (PostgreSQL + ${isProd ? 'تولید' : 'توسعه'}).`);
  });

  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
