CREATE TABLE `calendar_links` (
	`id` text PRIMARY KEY NOT NULL,
	`round_id` text NOT NULL,
	`feed_id` text NOT NULL,
	`uid` text NOT NULL,
	`sequence` integer DEFAULT 0 NOT NULL,
	`start` integer NOT NULL,
	`end` integer,
	`all_day` integer DEFAULT false NOT NULL,
	`summary` text NOT NULL,
	`meeting_url` text,
	`state` text DEFAULT 'ok' NOT NULL,
	`change_note` text,
	`changed_at` integer,
	`last_seen_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_links_round_uq` ON `calendar_links` (`round_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_links_uid_uq` ON `calendar_links` (`uid`);--> statement-breakpoint
CREATE INDEX `calendar_links_feed_idx` ON `calendar_links` (`feed_id`);