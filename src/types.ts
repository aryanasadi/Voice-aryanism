export type AccentTheme = 'emerald' | 'jade' | 'forest' | 'mint';
export type NoiseCancellationMode = 'off' | 'standard' | 'advanced' | 'studio';
export type UserStatus = 'online' | 'idle' | 'dnd' | 'invisible';
export type ChannelType = 'text' | 'voice' | 'video';
export type PaymentGatewayId = 'abangateway' | 'zarinpal' | 'zibal';
export type MessageDensity = 'cozy' | 'compact';

export interface UserPreferences {
  theme: 'dark' | 'light';
  accent: AccentTheme;
  density: MessageDensity;
  noiseCancellation: NoiseCancellationMode;
  echoCancellation: boolean;
  autoGainControl: boolean;
  pushToTalk: boolean;
  micSensitivity: number; // 0-100
  inputVolume: number; // 0-150
  outputVolume: number; // 0-150
  inputDeviceId: string;
  outputDeviceId: string;
  twoFactorHint: boolean;
}

export interface SafeUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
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

export interface ServerSpace {
  id: string;
  name: string;
  shortName: string;
  description: string;
  ownerId: string;
  createdAt: string;
}

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  topic: string;
  type: ChannelType;
  isPrivate: boolean;
  isLocked: boolean;
  allowedUserIds: string[];
  premiumOnly: boolean;
  bitrateKbps: number;
  createdBy: string;
  createdAt: string;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

export interface ChatMessage {
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  authorRole: 'admin' | 'user';
  authorAvatar?: string;
  authorPremium: boolean;
  content: string;
  replyToId?: string | null;
  replyToSnippet?: string | null;
  replyToAuthor?: string | null;
  reactions: MessageReaction[];
  pinned: boolean;
  editedAt?: string | null;
  createdAt: string;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  tagline: string;
  priceToman: number;
  durationDays: number;
  active: boolean;
  highlighted: boolean;
  features: {
    screenShare1080p60: boolean;
    studioNoiseCancel: boolean;
    maxPrivateChannels: number;
    maxUploadMb: number;
    voiceBitrateKbps: number;
    customBadge: boolean;
  };
  perks: string[];
  createdAt: string;
}

export interface PaymentTransaction {
  id: string;
  orderId: string;
  userId: string;
  userDisplayName: string;
  planId: string;
  planName: string;
  gateway: PaymentGatewayId;
  amountToman: number;
  amountRial: number;
  payableRial: number;
  status: 'pending' | 'paid' | 'failed' | 'expired';
  mode: 'live' | 'sandbox';
  gatewayRef?: string | null;
  invoiceId?: string | null;
  paymentUrl?: string | null;
  note?: string | null;
  createdAt: string;
  verifiedAt?: string | null;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorName: string;
  action: string;
  target: string;
  detail: string;
  createdAt: string;
}

export interface GatewayStatusInfo {
  id: PaymentGatewayId;
  name: string;
  description: string;
  configured: boolean;
  mode: 'live' | 'sandbox';
  endpoint: string;
  webhookUrl: string;
  envVars: string[];
  notes: string[];
}

export interface VoiceParticipant {
  userId: string;
  displayName: string;
  avatarUrl?: string;
  premium: boolean;
  muted: boolean;
  deafened: boolean;
  videoOn: boolean;
  screenSharing: boolean;
  channelId: string;
}

export interface BootstrapInfo {
  needsAdminSetup: boolean;
  hasEnvAdmin: boolean;
  appName: string;
  memberCount: number;
  openChannelCount: number;
  voiceChannelCount: number;
}

export interface AdminOverview {
  totalUsers: number;
  activePremiumUsers: number;
  totalChannels: number;
  lockedChannels: number;
  totalMessages: number;
  verifiedRevenueToman: number;
  paidTransactionsCount: number;
  pendingTransactionsCount: number;
}
