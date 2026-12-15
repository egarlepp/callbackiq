CREATE TABLE `prep_items` (
	`id` text PRIMARY KEY NOT NULL,
	`round_id` text NOT NULL,
	`key` text,
	`title` text,
	`offset_days` integer,
	`done_at` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `prep_items_round_idx` ON `prep_items` (`round_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `prep_items_round_key_uq` ON `prep_items` (`round_id`,`key`);--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `debrief` text;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `debriefed_at` integer;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `thank_you` text;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `thank_you_model` text;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `thank_you_at` integer;--> statement-breakpoint
ALTER TABLE `roles` ADD `brief_notes` text;--> statement-breakpoint
ALTER TABLE `roles` ADD `brief_excluded` text DEFAULT '[]' NOT NULL;