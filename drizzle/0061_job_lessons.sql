CREATE TABLE `debrief_lesson_points` (
	`id` text PRIMARY KEY NOT NULL,
	`round_id` text NOT NULL,
	`point_key` text NOT NULL,
	`decision` text NOT NULL,
	`lesson_id` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`lesson_id`) REFERENCES `lessons`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `debrief_lesson_points_round_key_uq` ON `debrief_lesson_points` (`round_id`,`point_key`);--> statement-breakpoint
ALTER TABLE `lessons` ADD `source_round_id` text REFERENCES interview_rounds(id) ON DELETE set null;