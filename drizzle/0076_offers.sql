CREATE TABLE `offer_asks` (
	`id` text PRIMARY KEY NOT NULL,
	`offer_id` text NOT NULL,
	`term` text NOT NULL,
	`label` text,
	`value` text NOT NULL,
	`reason` text,
	`fact_id` text,
	`status` text DEFAULT 'to_ask' NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`fact_id`) REFERENCES `facts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `offer_asks_offer_idx` ON `offer_asks` (`offer_id`);--> statement-breakpoint
CREATE TABLE `offer_updates` (
	`id` text PRIMARY KEY NOT NULL,
	`offer_id` text NOT NULL,
	`date` text NOT NULL,
	`title` text NOT NULL,
	`note` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `offer_updates_offer_idx` ON `offer_updates` (`offer_id`);--> statement-breakpoint
CREATE TABLE `offers` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`rate` real DEFAULT 1 NOT NULL,
	`base` real,
	`bonus_pct` real,
	`sign_on` real,
	`equity_year` real,
	`equity_count` real DEFAULT 100 NOT NULL,
	`equity_note` text,
	`match_pct` real,
	`health` real,
	`days_off` real,
	`location` text,
	`start_date` text,
	`received_on` text,
	`answer_by` text,
	`answer_time` text,
	`target_base` real,
	`lowest_base` real,
	`ratings` text DEFAULT '{}' NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `offers_role_uq` ON `offers` (`role_id`);