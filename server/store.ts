import fs from 'fs';
import path from 'path';
import type {
  AuditLogEntry,
  Channel,
  ChatMessage,
  PaymentTransaction,
  SafeUser,
  ServerSpace,
  SubscriptionPlan,
  UserPreferences,
  UserStatus,
} from '../src/types';
import { hashPassword, safeId } from './security';

export interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  passwordHash: string;
  role: 'admin' | 'user';
  avatarUrl?: string;
  bio: string;
  status: UserStatus;
  banned: boolean;
  planId: string | null;
  planExpiresAt: string | null;
  createdAt: string;
  preferences: UserPreferences;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  userAgent: string;
}

export interface DatabaseSchema {
  version: number;
  users: StoredUser[];
  sessions: StoredSession[];
  servers: ServerSpace[];
  channels: Channel[];
  messages: ChatMessage[];
  plans: SubscriptionPlan[];
  transactions: PaymentTransaction[];
  auditLogs: AuditLogEntry[];
}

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

const DATA_DIR = path.resolve(process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data'));
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function createSeedDatabase(): DatabaseSchema {
  const now = new Date().toISOString();
  const serverId = 'srv_pazhvak_main';

  const plans: SubscriptionPlan[] = [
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
      createdAt: now,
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
      createdAt: now,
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
      createdAt: now,
    },
  ];

  const channels: Channel[] = [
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
      createdAt: now,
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
      createdAt: now,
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
      createdAt: now,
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
      createdAt: now,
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
      createdAt: now,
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
      createdAt: now,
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
      createdAt: now,
    },
  ];

  const messages: ChatMessage[] = [
    {
      id: 'msg_seed_1',
      channelId: 'ch_welcome',
      authorId: 'system',
      authorName: 'سامانه پژواک',
      authorRole: 'admin',
      authorPremium: true,
      content:
        'به پژواک خوش آمدید! اینجا می‌توانید چنل‌های متنی عمومی و خصوصی بسازید، وارد اتاق‌های صوتی و تصویری شوید، صفحه‌نمایش خود را به اشتراک بگذارید و از نویز کنسلینگ زنده در بخش تنظیمات صدا استفاده کنید.',
      reactions: [{ emoji: '💚', userIds: [] }],
      pinned: true,
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 3).toISOString(),
    },
    {
      id: 'msg_seed_2',
      channelId: 'ch_general',
      authorId: 'system',
      authorName: 'سامانه پژواک',
      authorRole: 'admin',
      authorPremium: true,
      content:
        'نکته امنیتی: پس از ورود اولین مدیر و ثبت نام در پنل ادمین، می‌توانید چنل‌ها را قفل یا باز کنید، اشتراک‌های جدید تعریف کنید و وضعیت درگاه‌های آبان گیت‌وی، زرین‌پال و زیبال را بررسی نمایید.',
      reactions: [],
      pinned: false,
      createdAt: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
    },
    {
      id: 'msg_seed_3',
      channelId: 'ch_dev',
      authorId: 'system',
      authorName: 'سامانه پژواک',
      authorRole: 'admin',
      authorPremium: true,
      content:
        'فایل‌های آماده استقرار PaaS شامل `Dockerfile`، `liara.json`، `render.yaml` و `Procfile` در ریشه پروژه قرار داده شده‌اند.\n```bash\nnpm install && npm run build && npm start\n```',
      reactions: [],
      pinned: false,
      createdAt: new Date(Date.now() - 1000 * 60 * 20).toISOString(),
    },
  ];

  return {
    version: 1,
    users: [],
    sessions: [],
    servers: [
      {
        id: serverId,
        name: 'سرور مرکزی پژواک',
        shortName: 'پژ',
        description: 'فضای اصلی گفت‌وگو، تماس صوتی و همکاری تیمی',
        ownerId: 'system',
        createdAt: now,
      },
    ],
    channels,
    messages,
    plans,
    transactions: [],
    auditLogs: [
      {
        id: safeId('log'),
        actorId: 'system',
        actorName: 'سیستم',
        action: 'راه‌اندازی اولیه',
        target: 'سرور مرکزی پژواک',
        detail: 'چنل‌ها و پلن‌های پیش‌فرض با موفقیت ایجاد شدند.',
        createdAt: now,
      },
    ],
  };
}

class DataStore {
  private data: DatabaseSchema;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.data = this.load();
    this.bootstrapEnvAdmin();
  }

  private ensureDir() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  private load(): DatabaseSchema {
    try {
      this.ensureDir();
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw) as DatabaseSchema;
        if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.channels)) {
          return parsed;
        }
      }
    } catch (err) {
      console.error('Failed to read store.json, creating fresh store:', err);
    }
    const seed = createSeedDatabase();
    this.data = seed;
    this.saveSync();
    return seed;
  }

  private bootstrapEnvAdmin() {
    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const envPassword = process.env.ADMIN_PASSWORD?.trim();
    if (!envEmail || !envPassword) return;

    const existing = this.data.users.find((u) => u.email.toLowerCase() === envEmail);
    if (existing) {
      existing.role = 'admin';
      existing.passwordHash = hashPassword(envPassword);
      existing.banned = false;
      this.saveSync();
      return;
    }

    const baseUsername = envEmail.split('@')[0]?.replace(/[^a-zA-Z0-9._-]/g, '') || 'admin';
    const adminUser: StoredUser = {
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
      planExpiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date().toISOString(),
      preferences: { ...DEFAULT_PREFERENCES },
    };
    this.data.users.push(adminUser);
    this.addAudit(adminUser.id, adminUser.displayName, 'تنظیم مدیر از محیط سرور', adminUser.email, 'حساب مدیر از طریق متغیرهای محیطی همگام‌سازی شد.');
    this.saveSync();
  }

  public saveSync() {
    try {
      this.ensureDir();
      const tmpPath = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, STORE_PATH);
    } catch (err) {
      console.error('Failed to persist store.json:', err);
    }
  }

  public scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveSync();
    }, 150);
  }

  public get snapshot(): DatabaseSchema {
    return this.data;
  }

  public hasAdmin(): boolean {
    return this.data.users.some((u) => u.role === 'admin');
  }

  public hasEnvAdmin(): boolean {
    return Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
  }

  public isUserPremium(user: StoredUser | SafeUser): boolean {
    if (user.role === 'admin') return true;
    if (!user.planId || user.planId === 'plan_free') return false;
    if (!user.planExpiresAt) return false;
    return new Date(user.planExpiresAt).getTime() > Date.now();
  }

  public toSafeUser(user: StoredUser): SafeUser {
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      role: user.role,
      avatarUrl: user.avatarUrl,
      bio: user.bio,
      status: user.status,
      banned: user.banned,
      planId: user.planId,
      planExpiresAt: user.planExpiresAt,
      createdAt: user.createdAt,
      preferences: { ...DEFAULT_PREFERENCES, ...user.preferences },
    };
  }

  public canAccessChannel(user: StoredUser, channel: Channel): boolean {
    if (user.role === 'admin') return true;
    if (channel.premiumOnly && !this.isUserPremium(user)) return false;
    if (!channel.isPrivate) return true;
    return channel.createdBy === user.id || channel.allowedUserIds.includes(user.id);
  }

  public addAudit(actorId: string, actorName: string, action: string, target: string, detail: string) {
    this.data.auditLogs.unshift({
      id: safeId('log'),
      actorId,
      actorName,
      action,
      target,
      detail,
      createdAt: new Date().toISOString(),
    });
    if (this.data.auditLogs.length > 300) {
      this.data.auditLogs = this.data.auditLogs.slice(0, 300);
    }
    this.scheduleSave();
  }

  public pruneSessions() {
    const now = Date.now();
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
    if (this.data.sessions.length !== before) {
      this.scheduleSave();
    }
  }
}

export const db = new DataStore();
