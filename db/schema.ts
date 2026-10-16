import {sqliteTable,text,integer,primaryKey} from 'drizzle-orm/sqlite-core';
export const sharedQueues=sqliteTable('shared_queues',{
 id:text('id').primaryKey(),revision:integer('revision').notNull().default(0),mutationId:text('mutation_id').notNull(),adminHash:text('admin_hash').notNull(),metadata:text('metadata').notNull(),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull(),
});
export const sharedItems=sqliteTable('shared_items',{
 queueId:text('queue_id').notNull(),id:text('id').notNull(),value:text('value').notNull(),
},table=>[primaryKey({columns:[table.queueId,table.id]})]);
export const sharedOperations=sqliteTable('shared_operations',{
 queueId:text('queue_id').notNull(),id:text('id').notNull(),
},table=>[primaryKey({columns:[table.queueId,table.id]})]);
