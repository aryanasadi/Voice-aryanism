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
  Channel,
  ChannelType,
  ChatMessage,
  NoiseCancellationMode,
  PaymentGatewayId,
  PaymentTransaction,
  SubscriptionPlan,
  UserStatus,
  VoiceParticipant,
} from './src/types';
import { db, DEFAULT_PREFERENCES, type StoredUser } from './server/store';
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
} from './server/security';
import {
  fetchAbanInvoice,
  getGatewayStatuses,
  initiateGatewayPayment,
  simulateAbanTestPayment,
  verifyAbanWebhookSignature,
  verifyZarinpal,
  verifyZibal,
} from './server/payments';

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authTokenHash?: string;
}

const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

function createSessionForUser(user: StoredUser, userAgent: string): string {
  db.pruneSessions();
  const rawToken = createOpaqueToken();
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  db.snapshot.sessions.push({
    tokenHash,
    userId: user.id,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    userAgent: sanitizeText(userAgent, 180) || 'Browser',
  });
  db.scheduleSave();
  return rawToken;
}

function resolveUserFromToken(rawToken: string | undefined): { user: StoredUser; tokenHash: string } | null {
  if (!rawToken || rawToken.length < 24 || rawToken.length > 200) return null;
  const tokenHash = hashToken(rawToken);
  const session = db.snapshot.sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    db.snapshot.sessions = db.snapshot.sessions.filter((s) => s.tokenHash !== tokenHash);
    db.scheduleSave();
    return null;
  }
  const user = db.snapshot.users.find((u) => u.id === session.userId);
  if (!user || user.banned) return null;
  return { user, tokenHash };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
  const resolved = resolveUserFromToken(token);
  if (!resolved) {
    return res.status(401).json({ error: 'لطفاً ابتدا وارد حساب کاربری خود شوید.' });
  }
  req.authUser = resolved.user;
  req.authTokenHash = resolved.tokenHash;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.authUser || req.authUser.role !== 'admin') {
    return res.status(403).json({ error: 'این بخش فقط برای مدیر سرور قابل دسترسی است.' });
  }
  next();
}

function activatePlanForUser(user: StoredUser, plan: SubscriptionPlan) {
  const now = Date.now();
  const currentExpiry = user.planExpiresAt ? new Date(user.planExpiresAt).getTime() : 0;
  const baseTime = currentExpiry > now && user.planId === plan.id ? currentExpiry : now;
  user.planId = plan.id;
  user.planExpiresAt = new Date(baseTime + plan.durationDays * 24 * 60 * 60 * 1000).toISOString();
  db.scheduleSave();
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

function canUserIdAccessChannel(userId: string, channelId: string): boolean {
  const user = db.snapshot.users.find((u) => u.id === userId);
  const channel = db.snapshot.channels.find((ch) => ch.id === channelId);
  if (!user || !channel) return false;
  return db.canAccessChannel(user, channel);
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

      const tx = db.snapshot.transactions.find(
        (t) => (orderId && t.orderId === orderId) || (invoiceId && t.invoiceId === invoiceId)
      );
      if (!tx) {
        return res.status(404).json({ error: 'تراکنش یافت نشد.' });
      }

      if (tx.status === 'paid') {
        return res.status(200).json({ ok: true, status: 'already_verified' });
      }

      const isPaidEvent = event === 'invoice.paid' || event === 'paid' || event === 'already_verified' || data.status === 'paid';
      if (!isPaidEvent) {
        return res.status(200).json({ ok: true, received: event });
      }

      // Cross-verify invoice status with AbanGateway API directly
      if (tx.invoiceId && process.env.ABANGATEWAY_API_KEY?.trim()) {
        const remote = await fetchAbanInvoice(tx.invoiceId);
        if (remote && remote.status && remote.status !== 'paid' && remote.status !== 'already_verified') {
          return res.status(202).json({ ok: false, status: remote.status });
        }
        const paidRial = Number(remote?.payable_rial ?? data.payable_rial ?? tx.payableRial);
        if (Number.isFinite(paidRial) && paidRial < tx.payableRial) {
          tx.note = 'مبلغ واریزی کمتر از payable_rial بوده و نیازمند بررسی دستی است.';
          db.scheduleSave();
          return res.status(202).json({ ok: false, status: 'partially_paid' });
        }
      }

      tx.status = 'paid';
      tx.verifiedAt = new Date().toISOString();
      tx.gatewayRef = invoiceId || tx.gatewayRef;
      tx.note = 'تراکنش از طریق وب‌هوک امضاشده آبان گیت‌وی تایید شد.';

      const user = db.snapshot.users.find((u) => u.id === tx.userId);
      const plan = db.snapshot.plans.find((p) => p.id === tx.planId);
      if (user && plan) {
        activatePlanForUser(user, plan);
        db.addAudit(user.id, user.displayName, 'تایید وب‌هوک آبان گیت‌وی', tx.orderId, `اشتراک ${plan.name} فعال شد.`);
        broadcast({ type: 'subscription-updated', userId: user.id, planId: plan.id, planExpiresAt: user.planExpiresAt });
      }
      db.saveSync();
      return res.status(200).json({ ok: true, status: 'verified' });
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

  app.get('/api/bootstrap', (_req, res) => {
    const users = db.snapshot.users;
    const channels = db.snapshot.channels;
    res.json({
      needsAdminSetup: !db.hasAdmin() && !db.hasEnvAdmin(),
      hasEnvAdmin: db.hasEnvAdmin(),
      appName: 'پژواک',
      memberCount: users.length,
      openChannelCount: channels.filter((c) => !c.isPrivate && !c.isLocked).length,
      voiceChannelCount: channels.filter((c) => c.type === 'voice' || c.type === 'video').length,
    });
  });

  app.get('/api/plans', (_req, res) => {
    res.json({
      plans: db.snapshot.plans.filter((p) => p.active),
    });
  });

  // ---------- Auth Routes ----------
  app.post('/api/auth/claim-admin', authLimiter, (req, res) => {
    if (db.hasAdmin() || db.hasEnvAdmin()) {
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

    const newUser: StoredUser = {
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
      planExpiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date().toISOString(),
      preferences: { ...DEFAULT_PREFERENCES },
    };

    db.snapshot.users.push(newUser);
    db.addAudit(newUser.id, newUser.displayName, 'راه‌اندازی اولیه مدیر', newUser.email, 'اولین حساب مدیر سرور با موفقیت ثبت شد.');
    const token = createSessionForUser(newUser, req.headers['user-agent'] || '');
    db.saveSync();

    res.status(201).json({
      token,
      user: db.toSafeUser(newUser),
    });
  });

  app.post('/api/auth/register', authLimiter, (req, res) => {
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

    const duplicate = db.snapshot.users.find((u) => u.email.toLowerCase() === email || u.username.toLowerCase() === username);
    if (duplicate) {
      return res.status(409).json({ error: 'این ایمیل یا نام کاربری قبلاً ثبت شده است.' });
    }

    const newUser: StoredUser = {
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
      createdAt: new Date().toISOString(),
      preferences: { ...DEFAULT_PREFERENCES },
    };

    db.snapshot.users.push(newUser);
    db.addAudit(newUser.id, newUser.displayName, 'ثبت‌نام کاربر', newUser.username, 'حساب کاربری جدید ایجاد شد.');
    const token = createSessionForUser(newUser, req.headers['user-agent'] || '');
    db.saveSync();

    res.status(201).json({
      token,
      user: db.toSafeUser(newUser),
    });
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const identifier = sanitizeText(req.body?.identifier, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!identifier || !password) {
      return res.status(400).json({ error: 'ایمیل/نام کاربری و رمز عبور الزامی است.' });
    }

    const user = db.snapshot.users.find(
      (u) => u.email.toLowerCase() === identifier || u.username.toLowerCase() === identifier
    );
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'اطلاعات ورود نادرست است.' });
    }
    if (user.banned) {
      return res.status(403).json({ error: 'دسترسی این حساب کاربری مسدود شده است.' });
    }

    const token = createSessionForUser(user, req.headers['user-agent'] || '');
    db.addAudit(user.id, user.displayName, 'ورود به سیستم', user.username, 'نشست امن جدید ایجاد شد.');
    res.json({ token, user: db.toSafeUser(user) });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.authTokenHash) {
      db.snapshot.sessions = db.snapshot.sessions.filter((s) => s.tokenHash !== req.authTokenHash);
      db.scheduleSave();
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const activeSessions = db.snapshot.sessions
      .filter((s) => s.userId === user.id)
      .map((s) => ({
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        userAgent: s.userAgent,
        isCurrent: s.tokenHash === req.authTokenHash,
      }));
    res.json({
      user: db.toSafeUser(user),
      isPremium: db.isUserPremium(user),
      activeSessions,
    });
  });

  app.patch('/api/users/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (req.body?.displayName !== undefined) {
      const name = sanitizeText(req.body.displayName, 48);
      if (name.length >= 2) user.displayName = name;
    }
    if (req.body?.bio !== undefined) {
      user.bio = sanitizeText(req.body.bio, 220);
    }
    if (req.body?.status && ['online', 'idle', 'dnd', 'invisible'].includes(req.body.status)) {
      user.status = req.body.status as UserStatus;
    }
    if (req.body?.preferences && typeof req.body.preferences === 'object') {
      const p = req.body.preferences as Record<string, any>;
      if (p.theme === 'dark' || p.theme === 'light') user.preferences.theme = p.theme;
      if (['emerald', 'jade', 'forest', 'mint'].includes(p.accent)) {
        user.preferences.accent = p.accent as AccentTheme;
      }
      if (p.density === 'cozy' || p.density === 'compact') user.preferences.density = p.density;
      if (['off', 'standard', 'advanced', 'studio'].includes(p.noiseCancellation)) {
        if (p.noiseCancellation === 'studio' && !db.isUserPremium(user)) {
          return res.status(403).json({ error: 'حالت نویز کنسلینگ استودیویی ویژه اشتراک پرو است.' });
        }
        user.preferences.noiseCancellation = p.noiseCancellation as NoiseCancellationMode;
      }
      if (typeof p.echoCancellation === 'boolean') user.preferences.echoCancellation = p.echoCancellation;
      if (typeof p.autoGainControl === 'boolean') user.preferences.autoGainControl = p.autoGainControl;
      if (typeof p.pushToTalk === 'boolean') user.preferences.pushToTalk = p.pushToTalk;
      if (typeof p.twoFactorHint === 'boolean') user.preferences.twoFactorHint = p.twoFactorHint;
      if (typeof p.micSensitivity === 'number') {
        user.preferences.micSensitivity = Math.max(0, Math.min(100, Math.round(p.micSensitivity)));
      }
      if (typeof p.inputVolume === 'number') {
        user.preferences.inputVolume = Math.max(0, Math.min(150, Math.round(p.inputVolume)));
      }
      if (typeof p.outputVolume === 'number') {
        user.preferences.outputVolume = Math.max(0, Math.min(150, Math.round(p.outputVolume)));
      }
      if (typeof p.inputDeviceId === 'string') {
        user.preferences.inputDeviceId = sanitizeText(p.inputDeviceId, 160) || 'default';
      }
      if (typeof p.outputDeviceId === 'string') {
        user.preferences.outputDeviceId = sanitizeText(p.outputDeviceId, 160) || 'default';
      }
    }
    db.scheduleSave();
    broadcast({ type: 'member-updated', user: { id: user.id, displayName: user.displayName, status: user.status, avatarUrl: user.avatarUrl, bio: user.bio, role: user.role, premium: db.isUserPremium(user) } });
    res.json({ user: db.toSafeUser(user), isPremium: db.isUserPremium(user) });
  });

  app.post('/api/users/me/revoke-other-sessions', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.snapshot.sessions = db.snapshot.sessions.filter(
      (s) => s.userId !== user.id || s.tokenHash === req.authTokenHash
    );
    db.addAudit(user.id, user.displayName, 'خروج از سایر نشست‌ها', user.username, 'سایر توکن‌های فعال کاربر باطل شدند.');
    db.scheduleSave();
    res.json({ ok: true });
  });

  app.get('/api/users/directory', requireAuth, (_req: AuthedRequest, res) => {
    const members = db.snapshot.users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      avatarUrl: u.avatarUrl,
      bio: u.bio,
      status: u.status,
      premium: db.isUserPremium(u),
    }));
    res.json({ members, onlineUserIds: getOnlineUserIds(), voiceParticipants: getVoiceParticipantsList() });
  });

  // ---------- Workspace: Servers & Channels ----------
  app.get('/api/workspace', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const visibleChannels = db.snapshot.channels.filter((ch) =>
      user.role === 'admin' ? true : !ch.isPrivate || ch.createdBy === user.id || ch.allowedUserIds.includes(user.id)
    );
    res.json({
      servers: db.snapshot.servers,
      channels: visibleChannels,
      plans: db.snapshot.plans.filter((p) => p.active),
      voiceParticipants: getVoiceParticipantsList(),
      onlineUserIds: getOnlineUserIds(),
    });
  });

  app.post('/api/channels', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const name = sanitizeText(req.body?.name, 40).replace(/\s+/g, '-');
    const topic = sanitizeText(req.body?.topic, 140);
    const type: ChannelType = ['text', 'voice', 'video'].includes(req.body?.type) ? req.body.type : 'text';
    const isPrivate = Boolean(req.body?.isPrivate);
    const premiumOnly = Boolean(req.body?.premiumOnly && user.role === 'admin');
    const rawAllowed = Array.isArray(req.body?.allowedUserIds) ? req.body.allowedUserIds : [];
    const allowedUserIds = Array.from(
      new Set([
        user.id,
        ...rawAllowed.filter((id: unknown): id is string => typeof id === 'string' && db.snapshot.users.some((u) => u.id === id)),
      ])
    ).slice(0, 50);

    if (name.length < 2) {
      return res.status(400).json({ error: 'نام چنل باید حداقل ۲ کاراکتر باشد.' });
    }

    if (isPrivate && user.role !== 'admin') {
      const userPlan = db.snapshot.plans.find((p) => p.id === user.planId) || db.snapshot.plans[0];
      const maxPrivate = db.isUserPremium(user) ? userPlan?.features.maxPrivateChannels ?? 25 : 2;
      const ownedPrivate = db.snapshot.channels.filter((c) => c.isPrivate && c.createdBy === user.id).length;
      if (ownedPrivate >= maxPrivate) {
        return res.status(403).json({
          error: `شما به سقف ساخت چنل خصوصی (${maxPrivate} چنل) رسیده‌اید. برای ساخت چنل بیشتر اشتراک پرو تهیه کنید.`,
        });
      }
    }

    const channel: Channel = {
      id: safeId('ch'),
      serverId: db.snapshot.servers[0]?.id || 'srv_pazhvak_main',
      name,
      topic,
      type,
      isPrivate,
      isLocked: false,
      allowedUserIds: isPrivate ? allowedUserIds : [],
      premiumOnly,
      bitrateKbps: type === 'voice' || type === 'video' ? (premiumOnly ? 192 : 96) : 64,
      createdBy: user.id,
      createdAt: new Date().toISOString(),
    };

    db.snapshot.channels.push(channel);
    db.addAudit(user.id, user.displayName, 'ساخت چنل جدید', channel.name, isPrivate ? 'چنل خصوصی ساخته شد.' : 'چنل عمومی ساخته شد.');
    db.saveSync();

    broadcast({ type: 'channel-created', channel }, (c) => {
      if (!channel.isPrivate) return true;
      return Boolean(c.userId && canUserIdAccessChannel(c.userId, channel.id));
    });

    res.status(201).json({ channel });
  });

  app.patch('/api/channels/:channelId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const channel = db.snapshot.channels.find((c) => c.id === req.params.channelId);
    if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });

    const isAdmin = user.role === 'admin';
    const isCreator = channel.createdBy === user.id;
    if (!isAdmin && !isCreator) {
      return res.status(403).json({ error: 'اجازه ویرایش این چنل را ندارید.' });
    }

    if (typeof req.body?.name === 'string') {
      const cleaned = sanitizeText(req.body.name, 40).replace(/\s+/g, '-');
      if (cleaned.length >= 2) channel.name = cleaned;
    }
    if (typeof req.body?.topic === 'string') {
      channel.topic = sanitizeText(req.body.topic, 140);
    }
    if (typeof req.body?.isPrivate === 'boolean') {
      channel.isPrivate = req.body.isPrivate;
      if (channel.isPrivate && !channel.allowedUserIds.includes(user.id)) {
        channel.allowedUserIds.push(user.id);
      }
    }
    if (Array.isArray(req.body?.allowedUserIds)) {
      const validIds = (req.body.allowedUserIds as unknown[]).filter(
        (id): id is string => typeof id === 'string' && db.snapshot.users.some((u) => u.id === id)
      );
      channel.allowedUserIds = Array.from(new Set(validIds)).slice(0, 50);
    }
    if (isAdmin && typeof req.body?.isLocked === 'boolean') {
      channel.isLocked = req.body.isLocked;
      db.addAudit(
        user.id,
        user.displayName,
        channel.isLocked ? 'بستن و قفل کردن چنل' : 'بازگشایی چنل',
        channel.name,
        channel.isLocked ? 'چنل توسط مدیر بسته شد.' : 'چنل دوباره فعال شد.'
      );
      if (channel.isLocked) {
        // Disconnect everyone from voice if locked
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
      channel.premiumOnly = req.body.premiumOnly;
    }

    db.saveSync();
    broadcast({ type: 'channel-updated', channel });
    res.json({ channel });
  });

  app.delete('/api/channels/:channelId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const channel = db.snapshot.channels.find((c) => c.id === req.params.channelId);
    if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });
    if (user.role !== 'admin' && channel.createdBy !== user.id) {
      return res.status(403).json({ error: 'اجازه حذف این چنل را ندارید.' });
    }

    db.snapshot.channels = db.snapshot.channels.filter((c) => c.id !== channel.id);
    db.snapshot.messages = db.snapshot.messages.filter((m) => m.channelId !== channel.id);
    db.addAudit(user.id, user.displayName, 'حذف چنل', channel.name, 'چنل و پیام‌های آن حذف شدند.');
    db.saveSync();

    broadcast({ type: 'channel-deleted', channelId: channel.id });
    res.json({ ok: true });
  });

  // ---------- Messages ----------
  app.get('/api/channels/:channelId/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const channel = db.snapshot.channels.find((c) => c.id === req.params.channelId);
    if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });
    if (!db.canAccessChannel(user, channel)) {
      return res.status(403).json({ error: channel.premiumOnly ? 'این چنل ویژه اعضای پرو است.' : 'شما به این چنل خصوصی دسترسی ندارید.' });
    }

    const q = sanitizeText(req.query.q, 80).toLowerCase();
    let messages = db.snapshot.messages.filter((m) => m.channelId === channel.id);
    if (q) {
      messages = messages.filter(
        (m) => m.content.toLowerCase().includes(q) || m.authorName.toLowerCase().includes(q)
      );
    }
    res.json({ messages: messages.slice(-150) });
  });

  app.post('/api/channels/:channelId/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const channel = db.snapshot.channels.find((c) => c.id === req.params.channelId);
    if (!channel) return res.status(404).json({ error: 'چنل پیدا نشد.' });
    if (!db.canAccessChannel(user, channel)) {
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
      const target = db.snapshot.messages.find((m) => m.id === req.body.replyToId && m.channelId === channel.id);
      if (target) {
        replyToId = target.id;
        replyToAuthor = target.authorName;
        replyToSnippet = target.content.slice(0, 70);
      }
    }

    const msg: ChatMessage = {
      id: safeId('msg'),
      channelId: channel.id,
      authorId: user.id,
      authorName: user.displayName,
      authorRole: user.role,
      authorAvatar: user.avatarUrl,
      authorPremium: db.isUserPremium(user),
      content,
      replyToId,
      replyToSnippet,
      replyToAuthor,
      reactions: [],
      pinned: false,
      createdAt: new Date().toISOString(),
    };

    db.snapshot.messages.push(msg);
    if (db.snapshot.messages.length > 2500) {
      db.snapshot.messages = db.snapshot.messages.slice(-2500);
    }
    db.scheduleSave();

    broadcast({ type: 'message-created', message: msg }, (c) => Boolean(c.userId && canUserIdAccessChannel(c.userId, channel.id)));
    res.status(201).json({ message: msg });
  });

  app.patch('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const msg = db.snapshot.messages.find((m) => m.id === req.params.messageId);
    if (!msg) return res.status(404).json({ error: 'پیام یافت نشد.' });

    if (typeof req.body?.pinned === 'boolean' && user.role === 'admin') {
      msg.pinned = req.body.pinned;
      db.scheduleSave();
      broadcast({ type: 'message-updated', message: msg });
      return res.json({ message: msg });
    }

    if (msg.authorId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'فقط نویسنده یا مدیر می‌تواند این پیام را ویرایش کند.' });
    }

    const content = sanitizeText(req.body?.content, 2000);
    if (!content) return res.status(400).json({ error: 'متن پیام خالی است.' });
    msg.content = content;
    msg.editedAt = new Date().toISOString();
    db.scheduleSave();
    broadcast({ type: 'message-updated', message: msg });
    res.json({ message: msg });
  });

  app.post('/api/messages/:messageId/react', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const msg = db.snapshot.messages.find((m) => m.id === req.params.messageId);
    if (!msg) return res.status(404).json({ error: 'پیام یافت نشد.' });
    if (!canUserIdAccessChannel(user.id, msg.channelId)) {
      return res.status(403).json({ error: 'دسترسی ندارید.' });
    }

    const emoji = sanitizeText(req.body?.emoji, 12);
    if (!emoji) return res.status(400).json({ error: 'واکنش نامعتبر است.' });

    let existing = msg.reactions.find((r) => r.emoji === emoji);
    if (!existing) {
      msg.reactions.push({ emoji, userIds: [user.id] });
    } else if (existing.userIds.includes(user.id)) {
      existing.userIds = existing.userIds.filter((id) => id !== user.id);
      if (existing.userIds.length === 0) {
        msg.reactions = msg.reactions.filter((r) => r.emoji !== emoji);
      }
    } else {
      existing.userIds.push(user.id);
    }

    db.scheduleSave();
    broadcast({ type: 'message-updated', message: msg });
    res.json({ message: msg });
  });

  app.delete('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const msg = db.snapshot.messages.find((m) => m.id === req.params.messageId);
    if (!msg) return res.status(404).json({ error: 'پیام یافت نشد.' });
    if (msg.authorId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'اجازه حذف این پیام را ندارید.' });
    }
    db.snapshot.messages = db.snapshot.messages.filter((m) => m.id !== msg.id);
    db.scheduleSave();
    broadcast({ type: 'message-deleted', messageId: msg.id, channelId: msg.channelId });
    res.json({ ok: true });
  });

  // ---------- Payments (AbanGateway, ZarinPal v4, Zibal v1) ----------
  app.get('/api/payments/gateways', (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    res.json({ gateways: getGatewayStatuses(baseUrl) });
  });

  app.get('/api/payments/my-transactions', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const transactions = db.snapshot.transactions.filter((t) => t.userId === user.id).slice(0, 50);
    res.json({ transactions });
  });

  app.post('/api/payments/create', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const planId = sanitizeText(req.body?.planId, 60);
    const gateway = sanitizeText(req.body?.gateway, 30) as PaymentGatewayId;

    if (!['abangateway', 'zarinpal', 'zibal'].includes(gateway)) {
      return res.status(400).json({ error: 'درگاه پرداخت انتخاب‌شده معتبر نیست.' });
    }

    const plan = db.snapshot.plans.find((p) => p.id === planId && p.active);
    if (!plan || plan.priceToman <= 0) {
      return res.status(400).json({ error: 'پلن انتخاب‌شده قابل پرداخت نیست.' });
    }

    const orderId = `PZV-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}`;
    const tx: PaymentTransaction = {
      id: safeId('tx'),
      orderId,
      userId: user.id,
      userDisplayName: user.displayName,
      planId: plan.id,
      planName: plan.name,
      gateway,
      amountToman: plan.priceToman,
      amountRial: Math.round(plan.priceToman * 10),
      payableRial: Math.round(plan.priceToman * 10),
      status: 'pending',
      mode: 'sandbox',
      createdAt: new Date().toISOString(),
    };

    try {
      const baseUrl = resolveBaseUrl(req);
      const result = await initiateGatewayPayment({
        gateway,
        transaction: tx,
        userEmail: user.email,
        baseUrl,
      });

      tx.mode = result.mode;
      tx.paymentUrl = result.paymentUrl;
      tx.invoiceId = result.invoiceId;
      tx.gatewayRef = result.gatewayRef;
      tx.payableRial = result.payableRial;
      tx.note = result.note;

      db.snapshot.transactions.unshift(tx);
      db.addAudit(
        user.id,
        user.displayName,
        'ایجاد تراکنش پرداخت',
        tx.orderId,
        `درگاه: ${gateway} | مبلغ: ${plan.priceToman} تومان`
      );
      db.saveSync();

      res.status(201).json({ transaction: tx });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در برقراری ارتباط با درگاه پرداخت.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/payments/sandbox-confirm', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const txId = sanitizeText(req.body?.transactionId, 80);
    const tx = db.snapshot.transactions.find((t) => t.id === txId);
    if (!tx) return res.status(404).json({ error: 'تراکنش یافت نشد.' });
    if (tx.userId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'اجازه دسترسی به این تراکنش را ندارید.' });
    }
    if (tx.status === 'paid') {
      return res.json({ transaction: tx, user: db.toSafeUser(user), status: 'already_verified' });
    }
    if (tx.mode !== 'sandbox') {
      return res.status(403).json({ error: 'تایید دستی برای تراکنش‌های واقعی (Live) مجاز نیست.' });
    }

    // If real AbanGateway ag_test_ key is configured, trigger their official simulate-payment endpoint
    if (tx.gateway === 'abangateway' && tx.invoiceId && process.env.ABANGATEWAY_API_KEY?.trim().startsWith('ag_test_')) {
      const sim = await simulateAbanTestPayment(tx.invoiceId);
      if (!sim.ok) {
        return res.status(502).json({ error: sim.message });
      }
    }

    tx.status = 'paid';
    tx.verifiedAt = new Date().toISOString();
    tx.note = 'پرداخت آزمایشی (Sandbox) تایید و اشتراک کاربر فعال شد.';

    const owner = db.snapshot.users.find((u) => u.id === tx.userId);
    const plan = db.snapshot.plans.find((p) => p.id === tx.planId);
    if (owner && plan) {
      activatePlanForUser(owner, plan);
      db.addAudit(owner.id, owner.displayName, 'تایید پرداخت آزمایشی', tx.orderId, `اشتراک ${plan.name} فعال شد.`);
      broadcast({ type: 'subscription-updated', userId: owner.id, planId: plan.id, planExpiresAt: owner.planExpiresAt });
    }
    db.saveSync();

    res.json({
      transaction: tx,
      user: owner ? db.toSafeUser(owner) : db.toSafeUser(user),
      status: 'verified',
    });
  });

  // ZarinPal Callback (Server-Side Verify)
  app.get('/api/payments/callback/zarinpal', async (req, res) => {
    const orderId = sanitizeText(req.query.order_id, 80);
    const authority = sanitizeText(req.query.Authority, 120);
    const status = sanitizeText(req.query.Status, 20);
    const tx = db.snapshot.transactions.find((t) => t.orderId === orderId || t.invoiceId === authority);

    if (!tx) return res.redirect('/?payment_result=failed&reason=not_found');
    if (status !== 'OK') {
      tx.status = 'failed';
      tx.note = 'کاربر پرداخت زرین‌پال را لغو کرد.';
      db.saveSync();
      return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
    }

    const result = await verifyZarinpal(tx.amountRial, authority);
    if (!result.ok) {
      tx.status = 'failed';
      tx.note = result.message;
      db.saveSync();
      return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
    }

    if (tx.status !== 'paid') {
      tx.status = 'paid';
      tx.verifiedAt = new Date().toISOString();
      tx.gatewayRef = result.refId || authority;
      tx.note = result.message;
      const owner = db.snapshot.users.find((u) => u.id === tx.userId);
      const plan = db.snapshot.plans.find((p) => p.id === tx.planId);
      if (owner && plan) {
        activatePlanForUser(owner, plan);
        db.addAudit(owner.id, owner.displayName, 'تایید پرداخت زرین‌پال', tx.orderId, `کد رهگیری: ${tx.gatewayRef}`);
      }
      db.saveSync();
    }
    return res.redirect(`/?payment_result=success&order_id=${encodeURIComponent(tx.orderId)}`);
  });

  // Zibal Callback (Server-Side Verify)
  app.get('/api/payments/callback/zibal', async (req, res) => {
    const orderId = sanitizeText(req.query.order_id, 80);
    const trackId = sanitizeText(req.query.trackId, 60);
    const success = sanitizeText(req.query.success, 10);
    const tx = db.snapshot.transactions.find((t) => t.orderId === orderId || t.invoiceId === trackId);

    if (!tx) return res.redirect('/?payment_result=failed&reason=not_found');
    if (success !== '1') {
      tx.status = 'failed';
      tx.note = 'پرداخت در درگاه زیبال ناموفق یا لغو شد.';
      db.saveSync();
      return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
    }

    const result = await verifyZibal(trackId);
    if (!result.ok) {
      tx.status = 'failed';
      tx.note = result.message;
      db.saveSync();
      return res.redirect(`/?payment_result=failed&order_id=${encodeURIComponent(tx.orderId)}`);
    }

    if (tx.status !== 'paid') {
      tx.status = 'paid';
      tx.verifiedAt = new Date().toISOString();
      tx.gatewayRef = result.refId || trackId;
      tx.note = result.message;
      const owner = db.snapshot.users.find((u) => u.id === tx.userId);
      const plan = db.snapshot.plans.find((p) => p.id === tx.planId);
      if (owner && plan) {
        activatePlanForUser(owner, plan);
        db.addAudit(owner.id, owner.displayName, 'تایید پرداخت زیبال', tx.orderId, `کد رهگیری: ${tx.gatewayRef}`);
      }
      db.saveSync();
    }
    return res.redirect(`/?payment_result=success&order_id=${encodeURIComponent(tx.orderId)}`);
  });

  // ---------- Admin Panel Routes ----------
  app.get('/api/admin/overview', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const users = db.snapshot.users;
    const channels = db.snapshot.channels;
    const transactions = db.snapshot.transactions;
    const paidTxs = transactions.filter((t) => t.status === 'paid');
    const overview: AdminOverview = {
      totalUsers: users.length,
      activePremiumUsers: users.filter((u) => db.isUserPremium(u)).length,
      totalChannels: channels.length,
      lockedChannels: channels.filter((c) => c.isLocked).length,
      totalMessages: db.snapshot.messages.length,
      verifiedRevenueToman: paidTxs.reduce((sum, t) => sum + t.amountToman, 0),
      paidTransactionsCount: paidTxs.length,
      pendingTransactionsCount: transactions.filter((t) => t.status === 'pending').length,
    };

    const baseUrl = resolveBaseUrl(req);
    res.json({
      overview,
      users: users.map((u) => db.toSafeUser(u)),
      channels,
      plans: db.snapshot.plans,
      transactions: transactions.slice(0, 100),
      auditLogs: db.snapshot.auditLogs.slice(0, 100),
      gateways: getGatewayStatuses(baseUrl),
    });
  });

  app.post('/api/admin/plans', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const name = sanitizeText(req.body?.name, 50);
    const tagline = sanitizeText(req.body?.tagline, 120);
    const priceToman = Math.max(0, Math.round(Number(req.body?.priceToman || 0)));
    const durationDays = Math.max(1, Math.min(3650, Math.round(Number(req.body?.durationDays || 30))));
    if (name.length < 2) return res.status(400).json({ error: 'نام پلن اشتراک الزامی است.' });

    const featuresInput = req.body?.features || {};
    const perks = Array.isArray(req.body?.perks)
      ? req.body.perks.map((x: unknown) => sanitizeText(x, 120)).filter(Boolean).slice(0, 12)
      : [];

    const plan: SubscriptionPlan = {
      id: safeId('plan'),
      name,
      tagline,
      priceToman,
      durationDays,
      active: req.body?.active !== false,
      highlighted: Boolean(req.body?.highlighted),
      features: {
        screenShare1080p60: Boolean(featuresInput.screenShare1080p60),
        studioNoiseCancel: Boolean(featuresInput.studioNoiseCancel),
        maxPrivateChannels: Math.max(0, Math.min(1000, Math.round(Number(featuresInput.maxPrivateChannels ?? 10)))),
        maxUploadMb: Math.max(5, Math.min(2000, Math.round(Number(featuresInput.maxUploadMb ?? 50)))),
        voiceBitrateKbps: Math.max(32, Math.min(512, Math.round(Number(featuresInput.voiceBitrateKbps ?? 128)))),
        customBadge: Boolean(featuresInput.customBadge),
      },
      perks,
      createdAt: new Date().toISOString(),
    };

    db.snapshot.plans.push(plan);
    db.addAudit(user.id, user.displayName, 'تعریف اشتراک جدید', plan.name, `قیمت: ${plan.priceToman} تومان | مدت: ${plan.durationDays} روز`);
    db.saveSync();
    broadcast({ type: 'plans-updated', plans: db.snapshot.plans.filter((p) => p.active) });
    res.status(201).json({ plan });
  });

  app.patch('/api/admin/plans/:planId', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const plan = db.snapshot.plans.find((p) => p.id === req.params.planId);
    if (!plan) return res.status(404).json({ error: 'پلن پیدا نشد.' });

    if (typeof req.body?.name === 'string' && sanitizeText(req.body.name, 50).length >= 2) {
      plan.name = sanitizeText(req.body.name, 50);
    }
    if (typeof req.body?.tagline === 'string') {
      plan.tagline = sanitizeText(req.body.tagline, 120);
    }
    if (req.body?.priceToman !== undefined) {
      plan.priceToman = Math.max(0, Math.round(Number(req.body.priceToman)));
    }
    if (req.body?.durationDays !== undefined) {
      plan.durationDays = Math.max(1, Math.min(3650, Math.round(Number(req.body.durationDays))));
    }
    if (typeof req.body?.active === 'boolean') plan.active = req.body.active;
    if (typeof req.body?.highlighted === 'boolean') plan.highlighted = req.body.highlighted;
    if (Array.isArray(req.body?.perks)) {
      plan.perks = req.body.perks.map((x: unknown) => sanitizeText(x, 120)).filter(Boolean).slice(0, 12);
    }
    if (req.body?.features && typeof req.body.features === 'object') {
      const f = req.body.features;
      plan.features = {
        screenShare1080p60: Boolean(f.screenShare1080p60 ?? plan.features.screenShare1080p60),
        studioNoiseCancel: Boolean(f.studioNoiseCancel ?? plan.features.studioNoiseCancel),
        maxPrivateChannels: Math.max(0, Math.min(1000, Math.round(Number(f.maxPrivateChannels ?? plan.features.maxPrivateChannels)))),
        maxUploadMb: Math.max(5, Math.min(2000, Math.round(Number(f.maxUploadMb ?? plan.features.maxUploadMb)))),
        voiceBitrateKbps: Math.max(32, Math.min(512, Math.round(Number(f.voiceBitrateKbps ?? plan.features.voiceBitrateKbps)))),
        customBadge: Boolean(f.customBadge ?? plan.features.customBadge),
      };
    }

    db.addAudit(user.id, user.displayName, 'ویرایش اشتراک', plan.name, `قیمت جدید: ${plan.priceToman} تومان`);
    db.saveSync();
    broadcast({ type: 'plans-updated', plans: db.snapshot.plans.filter((p) => p.active) });
    res.json({ plan });
  });

  app.delete('/api/admin/plans/:planId', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (req.params.planId === 'plan_free') {
      return res.status(400).json({ error: 'پلن پایه رایگان قابل حذف نیست.' });
    }
    const plan = db.snapshot.plans.find((p) => p.id === req.params.planId);
    if (!plan) return res.status(404).json({ error: 'پلن یافت نشد.' });
    db.snapshot.plans = db.snapshot.plans.filter((p) => p.id !== plan.id);
    db.addAudit(user.id, user.displayName, 'حذف اشتراک', plan.name, 'پلن اشتراک حذف شد.');
    db.saveSync();
    broadcast({ type: 'plans-updated', plans: db.snapshot.plans.filter((p) => p.active) });
    res.json({ ok: true });
  });

  app.patch('/api/admin/users/:userId', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const admin = req.authUser!;
    const target = db.snapshot.users.find((u) => u.id === req.params.userId);
    if (!target) return res.status(404).json({ error: 'کاربر یافت نشد.' });

    if (req.body?.role === 'admin' || req.body?.role === 'user') {
      if (target.id === admin.id && req.body.role !== 'admin') {
        return res.status(400).json({ error: 'نمی‌توانید نقش مدیر خودتان را لغو کنید.' });
      }
      target.role = req.body.role;
    }
    if (typeof req.body?.banned === 'boolean') {
      if (target.id === admin.id && req.body.banned) {
        return res.status(400).json({ error: 'امکان مسدود کردن حساب مدیر جاری وجود ندارد.' });
      }
      target.banned = req.body.banned;
      if (target.banned) {
        db.snapshot.sessions = db.snapshot.sessions.filter((s) => s.userId !== target.id);
      }
    }
    if (typeof req.body?.grantPlanId === 'string') {
      const plan = db.snapshot.plans.find((p) => p.id === req.body.grantPlanId);
      if (plan) {
        if (plan.id === 'plan_free') {
          target.planId = 'plan_free';
          target.planExpiresAt = null;
        } else {
          activatePlanForUser(target, plan);
        }
      }
    }

    db.addAudit(admin.id, admin.displayName, 'ویرایش دسترسی کاربر', target.username, `نقش: ${target.role} | مسدود: ${target.banned ? 'بله' : 'خیر'}`);
    db.saveSync();
    res.json({ user: db.toSafeUser(target) });
  });

  // ---------- Vite / Static Serving ----------
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        return res.sendFile(indexFile);
      }
      next();
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Centralized error handler (no stack leaks)
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'خطای داخلی سرور رخ داد.' });
    }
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

    ws.on('message', (raw) => {
      // Rate limit per socket (max 40 events / 5s)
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
        const resolved = resolveUserFromToken(typeof data.token === 'string' ? data.token : undefined);
        if (!resolved) {
          ws.send(JSON.stringify({ type: 'auth-error', error: 'نشست نامعتبر است.' }));
          return;
        }
        client.userId = resolved.user.id;
        ws.send(JSON.stringify({ type: 'auth-ok', userId: resolved.user.id }));
        broadcastPresence();
        return;
      }

      if (!client.userId) return;
      const user = db.snapshot.users.find((u) => u.id === client.userId);
      if (!user || user.banned) return;

      if (data.type === 'typing' && typeof data.channelId === 'string') {
        if (!canUserIdAccessChannel(user.id, data.channelId)) return;
        broadcast(
          { type: 'typing', channelId: data.channelId, userId: user.id, displayName: user.displayName },
          (c) => c.userId !== user.id && Boolean(c.userId && canUserIdAccessChannel(c.userId, data.channelId))
        );
        return;
      }

      if (data.type === 'voice-join' && typeof data.channelId === 'string') {
        const channel = db.snapshot.channels.find((ch) => ch.id === data.channelId);
        if (!channel || !db.canAccessChannel(user, channel)) {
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
          avatarUrl: user.avatarUrl,
          premium: db.isUserPremium(user),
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
    console.log(`پژواک روی پورت ${PORT} اجرا شد (حالت: ${isProd ? 'تولید' : 'توسعه'}).`);
  });

  process.on('SIGTERM', () => {
    db.saveSync();
    server.close(() => process.exit(0));
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
