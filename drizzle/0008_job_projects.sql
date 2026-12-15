CREATE TABLE `interview_rounds` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`name` text NOT NULL,
	`date` text NOT NULL,
	`time` text,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `interview_rounds_role_idx` ON `interview_rounds` (`role_id`);--> statement-breakpoint
CREATE INDEX `interview_rounds_date_idx` ON `interview_rounds` (`date`);--> statement-breakpoint
CREATE TABLE `job_files` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`file_id` text,
	`text` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `encrypted_files`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `job_files_role_idx` ON `job_files` (`role_id`);--> statement-breakpoint
CREATE TABLE `round_interviewers` (
	`round_id` text NOT NULL,
	`interviewer_id` text NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`interviewer_id`) REFERENCES `interviewers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `round_interviewers_uq` ON `round_interviewers` (`round_id`,`interviewer_id`);--> statement-breakpoint
CREATE INDEX `round_interviewers_interviewer_idx` ON `round_interviewers` (`interviewer_id`);--> statement-breakpoint
ALTER TABLE `roles` ADD `pay` text;--> statement-breakpoint
ALTER TABLE `roles` ADD `stage` text DEFAULT 'applied' NOT NULL;--> statement-breakpoint
ALTER TABLE `roles` ADD `outcome` text;