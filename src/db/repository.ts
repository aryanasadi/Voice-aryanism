import { and, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  channels,
  messages,
  plans,
  servers,
  sessions,
  transactions,
  users,
} from './schema.ts';
import type {
  AuditLogEntry,
  Channel,
  ChatMessage,
  PaymentTransaction,
  SafeUser,
  ServerSpace,
  SubscriptionPlan,
  UserPreferences,
} from '../types.ts';
import { hashPassword, safeId } from '../../server/security.ts';

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'dark',
  accent: 'emerald',
  density: 'cozy',
  noiseCancellation: 'advanced',
  echoCancellation: true,
  autoGainControl: true,
  pushToTalk: false,
  micSensitivity: 38,
  inputVolume: 100,
  outputVolume: 100,
  inputDeviceId: 'default',
  outputDeviceId: 'default',
  twoFactorHint: false,
};

export type DbUser = typeof users.$inferSelect;
export type DbChannel = typeof channels.$inferSelect;
export type DbMessage = typeof messages.$inferSelect;
export type DbPlan = typeof plans.$inferSelect;
export type DbTx = typeof transactions.$inferSelect;

function wrapDbError(context: string, error: unknown): never {
  console.error(`Database error (${context}):`, error);
  throw new Error('خطا در ارتباط با پایگاه داده. لطفاً دوباره تلاش کنید.', { cause: error });
}

export function isUserPremium(user: { role: string; planId: string | null; planExpiresAt: Date | string | null }): boolean {
  if (user.role === 'admin') return true;
  if (!user.planId || user.planId === 'plan_free') return false;
  if (!user.planExpiresAt) return false;
  const expiry = user.planExpiresAt instanceof Date ? user.planExpiresAt.getTime() : new Date(user.planExpiresAt).getTime();
  return expiry > Date.now();
}

export function toSafeUser(u: DbUser): SafeUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    email: u.email,
    role: u.role,
    avatarUrl: u.avatarUrl ?? undefined,
    bio: u.bio,
    status: u.status,
    banned: u.banned,
    planId: u.planId,
    planExpiresAt: u.planExpiresAt ? u.planExpiresAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
    preferences: { ...DEFAULT_PREFERENCES, ...(u.preferences || {}) },
  };
}

export function toChannel(c: DbChannel): Channel {
  return {
    id: c.id,
    serverId: c.serverId,
    name: c.name,
    topic: c.topic,
    type: c.type,
    isPrivate: c.isPrivate,
    isLocked: c.isLocked,
    allowedUserIds: Array.isArray(c.allowedUserIds) ? c.allowedUserIds : [],
    premiumOnly: c.premiumOnly,
    bitrateKbps: c.bitrateKbps,
    createdBy: c.createdBy,
    createdAt: c.createdAt.toISOString(),
  };
}

export function toMessage(m: DbMessage): ChatMessage {
  return {
    id: m.id,
    channelId: m.channelId,
    authorId: m.authorId,
    authorName: m.authorName,
    authorRole: m.authorRole,
    authorAvatar: m.authorAvatar ?? undefined,
    authorPremium: m.authorPremium,
    content: m.content,
    replyToId: m.replyToId,
    replyToSnippet: m.replyToSnippet,
    replyToAuthor: m.replyToAuthor,
    reactions: Array.isArray(m.reactions) ? m.reactions : [],
    pinned: m.pinned,
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
  };
}

export function toPlan(p: DbPlan): SubscriptionPlan {
  return {
    id: p.id,
    name: p.name,
    tagline: p.tagline,
    priceToman: p.priceToman,
    durationDays: p.durationDays,
    active: p.active,
    highlighted: p.highlighted,
    features: p.features,
    perks: Array.isArray(p.perks) ? p.perks : [],
    createdAt: p.createdAt.toISOString(),
  };
}

export function toTransaction(t: DbTx): PaymentTransaction {
  return {
    id: t.id,
    orderId: t.orderId,
    userId: t.userId,
    userDisplayName: t.userDisplayName,
    planId: t.planId,
    planName: t.planName,
    gateway: t.gateway,
    amountToman: t.amountToman,
    amountRial: t.amountRial,
    payableRial: t.payableRial,
    status: t.status,
    mode: t.mode,
    gatewayRef: t.gatewayRef,
    invoiceId: t.invoiceId,
    paymentUrl: t.paymentUrl,
    note: t.note,
    createdAt: t.createdAt.toISOString(),
    verifiedAt: t.verifiedAt ? t.verifiedAt.toISOString() : null,
  };
}

export function canAccessChannel(user: DbUser, channel: Channel | DbChannel): boolean {
  if (user.role === 'admin') return true;
  if (channel.premiumOnly && !isUserPremium(user)) return false;
  if (!channel.isPrivate) return true;
  const allowed = Array.isArray(channel.allowedUserIds) ? channel.allowedUserIds : [];
  return channel.createdBy === user.id || allowed.includes(user.id);
}

let seededOnce = false;
let seedingPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seededOnce) return;
  if (seedingPromise) return seedingPromise;

  seedingPromise = (async () => {
    try {
      const existingServer = await db.select({ id: servers.id }).from(servers).limit(1);
      if (existingServer.length === 0) {
        const serverId = 'srv_pazhvak_main';
        await db
          .insert(servers)
          .values({
            id: serverId,
            name: 'سرور مرکزی پژواک',
            shortName: 'پژ',
            description: 'فضای اصلی گفت‌وگو، تماس صوتی و همکاری تیمی',
            ownerId: 'system',
          })
          .onConflictDoNothing();

        await db
          .insert(plans)
          .values([
            {
              id: 'plan_free',
              name: 'پایه',
              tagline: 'برای تیم‌های کوچک و گفت‌وگوهای روزمره',
              priceToman: 0,
              durationDays: 3650,
              active: true,
              highlighted: false,
              features: {
                screenShare1080p60: false,
                studioNoiseCancel: false,
                maxPrivateChannels: 2,
                maxUploadMb: 15,
                voiceBitrateKbps: 64,
                customBadge: false,
              },
              perks: [
                'چنل‌های متنی و صوتی عمومی نامحدود',
                'شیر اسکرین استاندارد با کیفیت ۷۲۰p / ۳۰fps',
                'نویز کنسلینگ استاندارد و پیشرفته',
                'ساخت تا ۲ چنل خصوصی',
              ],
            },
            {
              id: 'plan_pro',
              name: 'پژواک پرو',
              tagline: 'برای استریمرها، تیم‌های فنی و اجتماعات حرفه‌ای',
              priceToman: 149000,
              durationDays: 30,
              active: true,
              highlighted: true,
              features: {
                screenShare1080p60: true,
                studioNoiseCancel: true,
                maxPrivateChannels: 25,
                maxUploadMb: 150,
                voiceBitrateKbps: 192,
                customBadge: true,
              },
              perks: [
                'شیر اسکرین با کیفیت ۱۰۸۰p / ۶۰fps',
                'نویز کنسلینگ استودیویی (پردازش چندمرحله‌ای)',
                'نرخ بیت صوتی بالا (۱۹۲ کیلوبیت بر ثانیه)',
                'ساخت تا ۲۵ چنل خصوصی با کنترل دسترسی',
                'نشان ویژه پرو کنار نام کاربری',
              ],
            },
            {
              id: 'plan_team',
              name: 'استودیو سازمانی',
              tagline: 'برای شرکت‌ها و مجموعه‌های نیازمند کنترل کامل',
              priceToman: 490000,
              durationDays: 90,
              active: true,
              highlighted: false,
              features: {
                screenShare1080p60: true,
                studioNoiseCancel: true,
                maxPrivateChannels: 200,
                maxUploadMb: 500,
                voiceBitrateKbps: 320,
                customBadge: true,
              },
              perks: [
                'اعتبار سه‌ماهه با تخفیف ویژه تیمی',
                'حداکثر کیفیت صدا (۳۲۰ کیلوبیت) و تصویر',
                'ساخت تا ۲۰۰ چنل خصوصی و مدیریت اعضا',
                'پشتیبانی اولویت‌دار برای اتصال درگاه‌ها',
                'دسترسی کامل به گزارش‌های امنیتی',
              ],
            },
          ])
          .onConflictDoNothing();

        await db
          .insert(channels)
          .values([
            {
              id: 'ch_welcome',
              serverId,
              name: 'خوش‌آمدگویی',
              topic: 'قوانین، معرفی پژواک و اطلاعیه‌های مهم سرور',
              type: 'text',
              isPrivate: false,
              isLocked: false,
              allowedUserIds: [],
              premiumOnly: false,
              bitrateKbps: 64,
              createdBy: 'system',
            },
            {
              id: 'ch_general',
              serverId,
              name: 'عمومی',
              topic: 'گفت‌وگوی آزاد، هماهنگی روزانه و تبادل نظر اعضا',
              type: 'text',
              isPrivate: false,
              isLocked: false,
              allowedUserIds: [],
              premiumOnly: false,
              bitrateKbps: 64,
              createdBy: 'system',
            },
            {
              id: 'ch_dev',
              serverId,
              name: 'فنی-و-توسعه',
              topic: 'بررسی کد، معماری وب‌RTC، امنیت و راهنمای استقرار روی PaaS',
              type: 'text',
              isPrivate: false,
              isLocked: false,
              allowedUserIds: [],
              premiumOnly: false,
              bitrateKbps: 64,
              createdBy: 'system',
            },
            {
              id: 'ch_private_core',
              serverId,
              name: 'اتاق-مدیریت',
              topic: 'چنل خصوصی برای هماهنگی مدیران و اعضای دعوت‌شده',
              type: 'text',
              isPrivate: true,
              isLocked: false,
              allowedUserIds: [],
              premiumOnly: false,
              bitrateKbps: 64,
              createdBy: 'system',
            },
            {
              id: 'ch_voice_lobby',
              serverId,
              name: 'لابی صوتی',
              topic: 'گفت‌وگوی صوتی زنده با نویز کنسلینگ خودکار',
              type: 'voice',
              isPrivate: false,
              isLocked: false,
              allowedUserIds: [],
              premiumOnly: false,
              bitrateKbps: 96,
              createdBy: 'system',
            },
            {
              id: 'ch_voice_studio',
              serverId,
              name: 'استودیو صدا',
              topic: 'اتاق صوتی با کیفیت استودیویی ویژه اعضای پرو',
              type: 'voice',
              isPrivate: false,
              isLocked: false,
              allowedUserIds: [],
              premiumOnly: true,
              bitrateKbps: 192,
              createdBy: 'system',
            },
            {
              id: 'ch_video_stage',
              serverId,
              name: 'ویدئو و شیر اسکرین',
              topic: 'تماس تصویری گروهی و اشتراک صفحه با وضوح بالا',
              type: 'video',
              isPrivate: false,
              isLocked: false,
              allowedUserIds: [],
              premiumOnly: false,
              bitrateKbps: 128,
              createdBy: 'system',
            },
          ])
          .onConflictDoNothing();

        await db
          .insert(messages)
          .values([
            {
              id: 'msg_seed_1',
              channelId: 'ch_welcome',
              authorId: 'system',
              authorName: 'سامانه پژواک',
              authorRole: 'admin',
              authorPremium: true,
              content:
                'به پژواک خوش آمدید! دیتابیس این نسخه به PostgreSQL متصل است و تمام چنل‌ها، پیام‌ها، کاربران و تراکنش‌ها به‌صورت پایدار ذخیره می‌شوند.',
              reactions: [{ emoji: '💚', userIds: [] }],
              pinned: true,
            },
            {
              id: 'msg_seed_2',
              channelId: 'ch_general',
              authorId: 'system',
              authorName: 'سامانه پژواک',
              authorRole: 'admin',
              authorPremium: true,
              content:
                'نکته امنیتی: در پنل ادمین می‌توانید چنل‌ها را قفل یا باز کنید، اشتراک‌های جدید تعریف کنید و وضعیت درگاه‌های آبان گیت‌وی، زرین‌پال و زیبال را بررسی نمایید.',
              reactions: [],
              pinned: false,
            },
            {
              id: 'msg_seed_3',
              channelId: 'ch_dev',
              authorId: 'system',
              authorName: 'سامانه پژواک',
              authorRole: 'admin',
              authorPremium: true,
              content:
                'متغیرهای اتصال PostgreSQL شامل `SQL_HOST`، `SQL_USER`، `SQL_PASSWORD` و `SQL_DB_NAME` هستند.\n```bash\nnpm install && npm run build && npm start\n```',
              reactions: [],
              pinned: false,
            },
          ])
          .onConflictDoNothing();

        await db
          .insert(auditLogs)
          .values({
            id: safeId('log'),
            actorId: 'system',
            actorName: 'سیستم',
            action: 'راه‌اندازی اولیه PostgreSQL',
            target: 'سرور مرکزی پژواک',
            detail: 'جداول و داده‌های پایه با موفقیت آماده شدند.',
          })
          .onConflictDoNothing();
      }

      // Optional env admin bootstrap (lazy on first request, never on module import)
      const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
      const envPassword = process.env.ADMIN_PASSWORD?.trim();
      if (envEmail && envPassword) {
        const baseUsername = envEmail.split('@')[0]?.replace(/[^a-zA-Z0-9._-]/g, '') || 'admin';
        const existing = await db.select().from(users).where(eq(users.email, envEmail)).limit(1);
        if (existing.length > 0) {
          await db
            .update(users)
            .set({ role: 'admin', banned: false, passwordHash: hashPassword(envPassword) })
            .where(eq(users.id, existing[0].id));
        } else {
          await db
            .insert(users)
            .values({
              id: safeId('usr'),
              username: baseUsername.slice(0, 24) || 'admin',
              displayName: 'مدیر سیستم',
              email: envEmail,
              passwordHash: hashPassword(envPassword),
              role: 'admin',
              bio: 'مدیر ارشد سرور پژواک',
              status: 'online',
              banned: false,
              planId: 'plan_team',
              planExpiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
              preferences: DEFAULT_PREFERENCES,
            })
            .onConflictDoNothing();
        }
      }

      seededOnce = true;
    } catch (error) {
      seedingPromise = null;
      wrapDbError('ensureSeeded', error);
    }
  })();

  return seedingPromise;
}

export async function hasAdmin(): Promise<boolean> {
  try {
    const rows = await db.select({ id: users.id }).from(users).where(eq(users.role, 'admin')).limit(1);
    return rows.length > 0;
  } catch (error) {
    wrapDbError('hasAdmin', error);
  }
}

export function hasEnvAdmin(): boolean {
  return Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
}

export async function addAudit(actorId: string, actorName: string, action: string, target: string, detail: string) {
  try {
    await db.insert(auditLogs).values({
      id: safeId('log'),
      actorId,
      actorName,
      action,
      target,
      detail,
    });
  } catch (error) {
    console.error('Failed to write audit log:', error);
  }
}

export async function upsertFirebaseUser(params: {
  uid: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
}): Promise<DbUser> {
  try {
    const emailLower = params.email.trim().toLowerCase();
    const existingByUid = await db.select().from(users).where(eq(users.uid, params.uid)).limit(1);
    if (existingByUid.length > 0) {
      const updated = await db
        .update(users)
        .set({
          email: emailLower,
          displayName: params.displayName || existingByUid[0].displayName,
          avatarUrl: params.avatarUrl ?? existingByUid[0].avatarUrl,
        })
        .where(eq(users.id, existingByUid[0].id))
        .returning();
      return updated[0];
    }

    const existingByEmail = await db.select().from(users).where(eq(users.email, emailLower)).limit(1);
    if (existingByEmail.length > 0) {
      const linked = await db
        .update(users)
        .set({
          uid: params.uid,
          avatarUrl: params.avatarUrl ?? existingByEmail[0].avatarUrl,
        })
        .where(eq(users.id, existingByEmail[0].id))
        .returning();
      return linked[0];
    }

    const baseUsername = (emailLower.split('@')[0]?.replace(/[^a-zA-Z0-9._-]/g, '') || 'user').slice(0, 20);
    const uniqueUsername = `${baseUsername}_${Math.floor(100 + Math.random() * 899)}`;
    const inserted = await db
      .insert(users)
      .values({
        id: safeId('usr'),
        uid: params.uid,
        username: uniqueUsername,
        displayName: params.displayName || baseUsername,
        email: emailLower,
        passwordHash: null,
        role: 'user',
        avatarUrl: params.avatarUrl ?? null,
        bio: '',
        status: 'online',
        banned: false,
        planId: 'plan_free',
        planExpiresAt: null,
        preferences: DEFAULT_PREFERENCES,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: emailLower },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    wrapDbError('upsertFirebaseUser', error);
  }
}

export async function createSessionRecord(tokenHash: string, userId: string, userAgent: string, expiresAt: Date) {
  try {
    await db.delete(sessions).where(lte(sessions.expiresAt, new Date()));
    await db.insert(sessions).values({
      tokenHash,
      userId,
      userAgent: userAgent.slice(0, 180) || 'Browser',
      expiresAt,
    });
  } catch (error) {
    wrapDbError('createSessionRecord', error);
  }
}

export async function findSessionUser(tokenHash: string): Promise<DbUser | null> {
  try {
    const rows = await db
      .select({ user: users, expiresAt: sessions.expiresAt })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (rows.length === 0 || rows[0].user.banned) return null;
    return rows[0].user;
  } catch (error) {
    wrapDbError('findSessionUser', error);
  }
}

export async function deleteSession(tokenHash: string) {
  try {
    await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  } catch (error) {
    wrapDbError('deleteSession', error);
  }
}

export async function activatePlanForUser(user: DbUser, plan: DbPlan): Promise<DbUser> {
  try {
    const now = Date.now();
    const currentExpiry = user.planExpiresAt ? user.planExpiresAt.getTime() : 0;
    const baseTime = currentExpiry > now && user.planId === plan.id ? currentExpiry : now;
    const nextExpiry = new Date(baseTime + plan.durationDays * 24 * 60 * 60 * 1000);
    const updated = await db
      .update(users)
      .set({ planId: plan.id, planExpiresAt: nextExpiry })
      .where(eq(users.id, user.id))
      .returning();
    return updated[0];
  } catch (error) {
    wrapDbError('activatePlanForUser', error);
  }
}

export async function getAllServers(): Promise<ServerSpace[]> {
  try {
    const rows = await db.select().from(servers);
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      shortName: s.shortName,
      description: s.description,
      ownerId: s.ownerId,
      createdAt: s.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('getAllServers', error);
  }
}

export async function getActivePlans(): Promise<SubscriptionPlan[]> {
  try {
    const rows = await db.select().from(plans).where(eq(plans.active, true));
    return rows.map(toPlan);
  } catch (error) {
    wrapDbError('getActivePlans', error);
  }
}

export async function getAllPlans(): Promise<SubscriptionPlan[]> {
  try {
    const rows = await db.select().from(plans);
    return rows.map(toPlan);
  } catch (error) {
    wrapDbError('getAllPlans', error);
  }
}

export async function getAllChannels(): Promise<DbChannel[]> {
  try {
    return await db.select().from(channels);
  } catch (error) {
    wrapDbError('getAllChannels', error);
  }
}

export async function getChannelById(id: string): Promise<DbChannel | null> {
  try {
    const rows = await db.select().from(channels).where(eq(channels.id, id)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    wrapDbError('getChannelById', error);
  }
}

export async function getUserById(id: string): Promise<DbUser | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    wrapDbError('getUserById', error);
  }
}

export async function getUserByIdentifier(identifier: string): Promise<DbUser | null> {
  try {
    const clean = identifier.trim().toLowerCase();
    const rows = await db
      .select()
      .from(users)
      .where(or(eq(users.email, clean), eq(users.username, clean)))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    wrapDbError('getUserByIdentifier', error);
  }
}

export async function getRecentAuditLogs(limitCount = 100): Promise<AuditLogEntry[]> {
  try {
    const rows = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limitCount);
    return rows.map((l) => ({
      id: l.id,
      actorId: l.actorId,
      actorName: l.actorName,
      action: l.action,
      target: l.target,
      detail: l.detail,
      createdAt: l.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('getRecentAuditLogs', error);
  }
}

export async function getBootstrapStats() {
  try {
    const [allUsers, allChannels] = await Promise.all([
      db.select({ id: users.id, role: users.role }).from(users),
      db.select({ isPrivate: channels.isPrivate, isLocked: channels.isLocked, type: channels.type }).from(channels),
    ]);
    return {
      needsAdminSetup: !allUsers.some((u) => u.role === 'admin') && !hasEnvAdmin(),
      hasEnvAdmin: hasEnvAdmin(),
      appName: 'پژواک',
      memberCount: allUsers.length,
      openChannelCount: allChannels.filter((c) => !c.isPrivate && !c.isLocked).length,
      voiceChannelCount: allChannels.filter((c) => c.type === 'voice' || c.type === 'video').length,
    };
  } catch (error) {
    wrapDbError('getBootstrapStats', error);
  }
}

export { db, eq, and, desc, isNull, gt, users, sessions, servers, channels, messages, plans, transactions, auditLogs };
