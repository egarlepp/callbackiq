CREATE TABLE `calibration_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`answer_count` integer NOT NULL,
	`answer_agreement` real NOT NULL,
	`dimension_agreement` real NOT NULL,
	`passed` integer NOT NULL,
	`per_dimension` text NOT NULL,
	`disagreements` text NOT NULL,
	`model` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `human_grades` (
	`id` text PRIMARY KEY NOT NULL,
	`attempt_id` text NOT NULL,
	`rubric_id` text NOT NULL,
	`rubric_version` integer NOT NULL,
	`grades` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `attempts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `human_grades_attempt_uq` ON `human_grades` (`attempt_id`);--> statement-breakpoint
ALTER TABLE `source_documents` ADD `interviewer_hints` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `source_documents` ADD `extraction` text;--> statement-breakpoint
ALTER TABLE `source_documents` ADD `error_code` text;