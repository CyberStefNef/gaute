import { sqliteTable, text, integer, primaryKey, index } from 'drizzle-orm/sqlite-core';
export const sharedQueues = sqliteTable('shared_queues', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull().default(0),
  mutationId: text('mutation_id').notNull(),
  adminHash: text('admin_hash').notNull(),
  metadata: text('metadata').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});
export const sharedItems = sqliteTable(
  'shared_items',
  {
    queueId: text('queue_id').notNull(),
    id: text('id').notNull(),
    value: text('value').notNull(),
  },
  (table) => [primaryKey({ columns: [table.queueId, table.id] })],
);
export const sharedOperations = sqliteTable(
  'shared_operations',
  {
    queueId: text('queue_id').notNull(),
    id: text('id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.queueId, table.id] })],
);

export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    queueId: text('queue_id').notNull(),
    memberId: text('member_id').notNull(),
    token: text('token').notNull(),
    language: text('language').notNull().default('en'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.queueId, table.memberId, table.token] })],
);
export const pushDeliveries = sqliteTable(
  'push_deliveries',
  {
    id: text('id').primaryKey(),
    queueId: text('queue_id').notNull(),
    memberId: text('member_id').notNull(),
    token: text('token').notNull(),
    payload: text('payload').notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: integer('next_attempt_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    leaseUntil: integer('lease_until').notNull().default(0),
    ticketId: text('ticket_id'),
  },
  (table) => [index('push_deliveries_due').on(table.nextAttemptAt)],
);
