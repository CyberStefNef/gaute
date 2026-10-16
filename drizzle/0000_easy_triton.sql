CREATE TABLE `shared_items` (
	`queue_id` text NOT NULL,
	`id` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`queue_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `shared_operations` (
	`queue_id` text NOT NULL,
	`id` text NOT NULL,
	PRIMARY KEY(`queue_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `shared_queues` (
	`id` text PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`mutation_id` text NOT NULL,
	`admin_hash` text NOT NULL,
	`metadata` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
