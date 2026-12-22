import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  ChannelType,
  MessageReaction,
  PaymentGatewayId,
  SubscriptionPlan,
  UserPreferences,
  UserStatus,
} from '../types.ts';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  uid: text('uid').unique(), // Firebase Auth UID for Google Sign-In
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'), // Null for Google-only accounts
  role: text('role').$type<'admin' | 'user'>().notNull().default('user'),
  avatarUrl: text('avatar_url'),
  bio: text('bio').notNull().default(''),
  status: text('status').$type<UserStatus>().notNull().default('online'),
  banned: boolean('banned').notNull().default(false),
  planId: text('plan_id').default('plan_free'),
  planExpiresAt: timestamp('plan_expires_at', { withTimezone: true }),
  preferences: jsonb('preferences').$type<UserPreferences>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  userAgent: text('user_agent').notNull().default('Browser'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const servers = pgTable('servers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  shortName: text('short_name').notNull(),
  description: text('description').notNull().default(''),
  ownerId: text('owner_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const channels = pgTable('channels', {
  id: text('id').primaryKey(),
  serverId: text('server_id')
    .notNull()
    .references(() => servers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  topic: text('topic').notNull().default(''),
  type: text('type').$type<ChannelType>().notNull().default('text'),
  isPrivate: boolean('is_private').notNull().default(false),
  isLocked: boolean('is_locked').notNull().default(false),
  allowedUserIds: jsonb('allowed_user_ids').$type<string[]>().notNull().default([]),
  premiumOnly: boolean('premium_only').notNull().default(false),
  bitrateKbps: integer('bitrate_kbps').notNull().default(64),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const messages = pgTable('messages', {
  id: text('id').primaryKey(),
  channelId: text('channel_id')
    .notNull()
    .references(() => channels.id, { onDelete: 'cascade' }),
  authorId: text('author_id').notNull(),
  authorName: text('author_name').notNull(),
  authorRole: text('author_role').$type<'admin' | 'user'>().notNull().default('user'),
  authorAvatar: text('author_avatar'),
  authorPremium: boolean('author_premium').notNull().default(false),
  content: text('content').notNull(),
  replyToId: text('reply_to_id'),
  replyToSnippet: text('reply_to_snippet'),
  replyToAuthor: text('reply_to_author'),
  reactions: jsonb('reactions').$type<MessageReaction[]>().notNull().default([]),
  pinned: boolean('pinned').notNull().default(false),
  editedAt: timestamp('edited_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const plans = pgTable('plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tagline: text('tagline').notNull().default(''),
  priceToman: integer('price_toman').notNull().default(0),
  durationDays: integer('duration_days').notNull().default(30),
  active: boolean('active').notNull().default(true),
  highlighted: boolean('highlighted').notNull().default(false),
  features: jsonb('features').$type<SubscriptionPlan['features']>().notNull(),
  perks: jsonb('perks').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const transactions = pgTable('transactions', {
  id: text('id').primaryKey(),
  orderId: text('order_id').notNull().unique(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  userDisplayName: text('user_display_name').notNull(),
  planId: text('plan_id').notNull(),
  planName: text('plan_name').notNull(),
  gateway: text('gateway').$type<PaymentGatewayId>().notNull(),
  amountToman: integer('amount_toman').notNull(),
  amountRial: integer('amount_rial').notNull(),
  payableRial: integer('payable_rial').notNull(),
  status: text('status').$type<'pending' | 'paid' | 'failed' | 'expired'>().notNull().default('pending'),
  mode: text('mode').$type<'live' | 'sandbox'>().notNull().default('sandbox'),
  gatewayRef: text('gateway_ref'),
  invoiceId: text('invoice_id'),
  paymentUrl: text('payment_url'),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').notNull(),
  actorName: text('actor_name').notNull(),
  action: text('action').notNull(),
  target: text('target').notNull(),
  detail: text('detail').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
