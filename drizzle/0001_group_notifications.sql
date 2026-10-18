CREATE TABLE IF NOT EXISTS `push_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`queue_id` text NOT NULL,
	`member_id` text NOT NULL,
	`token` text NOT NULL,
	`payload` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`ticket_id` text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `push_deliveries_due` ON `push_deliveries` (`next_attempt_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `push_subscriptions` (
	`queue_id` text NOT NULL,
	`member_id` text NOT NULL,
	`token` text NOT NULL,
	`language` text DEFAULT 'en' NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`queue_id`, `member_id`, `token`)
);
