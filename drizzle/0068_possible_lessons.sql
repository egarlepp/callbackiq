CREATE TABLE `lesson_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`decision` text,
	`lesson_id` text,
	`level` real,
	`ai` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`lesson_id`) REFERENCES `lessons`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lesson_suggestions_key_uq` ON `lesson_suggestions` (`key`);--> statement-breakpoint
ALTER TABLE `lessons` ADD `count_metric` text;--> statement-breakpoint
ALTER TABLE `lessons` ADD `count_target` real;