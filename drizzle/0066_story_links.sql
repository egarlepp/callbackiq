CREATE TABLE `story_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`headline` text,
	`situation` text DEFAULT '' NOT NULL,
	`task` text DEFAULT '' NOT NULL,
	`action` text DEFAULT '' NOT NULL,
	`result` text DEFAULT '' NOT NULL,
	`fact_ids` text DEFAULT '[]' NOT NULL,
	`new_achievement` text,
	`competencies` text DEFAULT '[]' NOT NULL,
	`answer_ids` text DEFAULT '[]' NOT NULL,
	`fits_story_id` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`fits_story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `answer_library` ADD `story_id` text REFERENCES stories(id) ON DELETE set null;