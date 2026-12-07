import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  text,
  integer,
  boolean,
  date,
  numeric,
  smallint,
  jsonb,
  index,
  uniqueIndex,
  char,
  bigint,
} from 'drizzle-orm/pg-core';

export const families = pgTable('families', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'restrict' }),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (table) => ({
  familyStatusIndex: index('idx_users_family_status').on(table.familyId, table.status),
}));

export const familyInvitations = pgTable('family_invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  createdBy: uuid('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const authSessions = pgTable('auth_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  deviceName: varchar('device_name', { length: 100 }),
  platform: varchar('platform', { length: 20 }).notNull().default('unknown'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => authSessions.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  rotatedAt: timestamp('rotated_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  replacedBy: uuid('replaced_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  kind: varchar('kind', { length: 20 }).notNull(),
  icon: varchar('icon', { length: 50 }),
  color: varchar('color', { length: 7 }),
  sortOrder: integer('sort_order').notNull().default(0),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const balanceState = pgTable('balance_state', {
  familyId: uuid('family_id').primaryKey().references(() => families.id, { onDelete: 'restrict' }),
  confirmedBalance: numeric('confirmed_balance', { precision: 19, scale: 2 }).notNull().default('0'),
  version: bigint('version', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const transactionRecurrences = pgTable('transaction_recurrences', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  categoryId: uuid('category_id').references(() => categories.id),
  name: varchar('name', { length: 255 }).notNull(),
  kind: varchar('kind', { length: 20 }).notNull(),
  amount: numeric('amount', { precision: 19, scale: 2 }).notNull(),
  businessDayNumber: smallint('business_day_number').notNull(),
  startsOn: date('starts_on').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  familyStatusIndex: index('idx_transaction_recurrences_family_status').on(
    table.familyId,
    table.status,
  ),
}));

export const transactions = pgTable('transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'restrict' }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  categoryId: uuid('category_id').references(() => categories.id),
  kind: varchar('kind', { length: 20 }).notNull(),
  status: varchar('status', { length: 20 }).notNull(),
  sourceType: varchar('source_type', { length: 30 }).notNull(),
  sourceId: uuid('source_id'),
  installmentNumber: integer('installment_number'),
  installmentsCount: integer('installments_count'),
  description: varchar('description', { length: 500 }).notNull(),
  amount: numeric('amount', { precision: 19, scale: 2 }).notNull(),
  occurredOn: date('occurred_on').notNull(),
  affectsBalance: boolean('affects_balance').notNull().default(true),
  paidOn: date('paid_on'),
  cardPurchaseId: uuid('card_purchase_id'),
  invoiceId: uuid('invoice_id'),
  subscriptionId: uuid('subscription_id'),
  recurrenceId: uuid('recurrence_id').references(() => transactionRecurrences.id),
  goalId: uuid('goal_id'),
  debtId: uuid('debt_id'),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (table) => ({
  familyDateIndex: index('idx_transactions_family_date').on(table.familyId, table.occurredOn),
  familyStatusIndex: index('idx_transactions_family_status').on(table.familyId, table.status, table.occurredOn),
}));

export const creditCards = pgTable('credit_cards', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  lastFourDigits: varchar('last_four_digits', { length: 4 }),
  creditLimit: numeric('credit_limit', { precision: 19, scale: 2 }).notNull(),
  closingDay: smallint('closing_day').notNull(),
  dueDay: smallint('due_day').notNull(),
  bestPurchaseDay: smallint('best_purchase_day'),
  color: varchar('color', { length: 7 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const cardPurchases = pgTable('card_purchases', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  creditCardId: uuid('credit_card_id').notNull().references(() => creditCards.id, { onDelete: 'restrict' }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  categoryId: uuid('category_id').references(() => categories.id),
  description: varchar('description', { length: 500 }).notNull(),
  totalAmount: numeric('total_amount', { precision: 19, scale: 2 }).notNull(),
  purchaseDate: date('purchase_date').notNull(),
  installmentsCount: integer('installments_count').notNull().default(1),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cardInvoices = pgTable('card_invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  familyId: uuid('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
  creditCardId: uuid('credit_card_id').notNull().references(() => creditCards.id, { onDelete: 'restrict' }),
  referenceMonth: char('reference_month', { length: 7 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('open'),
  closingDate: date('closing_date').notNull(),
  dueDate: date('due_date').notNull(),
  totalAmount: numeric('total_amount', { precision: 19, scale: 2 }).notNull().default('0'),
  paidAmount: numeric('paid_amount', { precision: 19, scale: 2 }).notNull().default('0'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  invoiceUnique: uniqueIndex('uq_card_invoice_month').on(table.creditCardId, table.referenceMonth),
}));

export const cardInstallments = pgTable('card_installments', {
  id: uuid('id').primaryKey().defaultRandom(),
  purchaseId: uuid('purchase_id').notNull().references(() => cardPurchases.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id').references(() => cardInvoices.id),
  installmentNumber: integer('installment_number').notNull(),
  amount: numeric('amount', { precision: 19, scale: 2 }).notNull(),
  dueDate: date('due_date').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('scheduled'),
  anticipatedAt: timestamp('anticipated_at', { withTimezone: true }),
  paidAt: timestamp('paid_at', { withTimezone: true }),
});

