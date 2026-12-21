CREATE TABLE `score_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`attempt_id` text NOT NULL,
	`methodology` text DEFAULT 'classic' NOT NULL,
	`rubric_id` text NOT NULL,
	`rubric_version` integer NOT NULL,
	`claude_scores` text NOT NULL,
	`scores` text NOT NULL,
	`notes` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `attempts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `score_reviews_attempt_method_uq` ON `score_reviews` (`attempt_id`,`methodology`);--> statement-breakpoint
ALTER TABLE `human_grades` ADD `blind` integer DEFAULT true NOT NULL;