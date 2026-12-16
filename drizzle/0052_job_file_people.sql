CREATE TABLE `__job_file_people_stash` (
	`job_file_id` text NOT NULL,
	`interviewer_id` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__job_file_people_stash`("job_file_id", "interviewer_id") SELECT "id", "interviewer_id" FROM `job_files` WHERE "interviewer_id" IS NOT NULL;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_job_files` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`file_id` text,
	`text` text,
	`hiring_step_id` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `encrypted_files`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`hiring_step_id`) REFERENCES `hiring_steps`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_job_files`("id", "role_id", "kind", "title", "file_id", "text", "hiring_step_id", "created_at") SELECT "id", "role_id", "kind", "title", "file_id", "text", "hiring_step_id", "created_at" FROM `job_files`;--> statement-breakpoint
DROP TABLE `job_files`;--> statement-breakpoint
ALTER TABLE `__new_job_files` RENAME TO `job_files`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `job_files_role_idx` ON `job_files` (`role_id`);--> statement-breakpoint
CREATE INDEX `job_files_step_idx` ON `job_files` (`hiring_step_id`);--> statement-breakpoint
CREATE TABLE `job_file_people` (
	`job_file_id` text NOT NULL,
	`interviewer_id` text NOT NULL,
	FOREIGN KEY (`job_file_id`) REFERENCES `job_files`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`interviewer_id`) REFERENCES `interviewers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_file_people_uq` ON `job_file_people` (`job_file_id`,`interviewer_id`);--> statement-breakpoint
CREATE INDEX `job_file_people_interviewer_idx` ON `job_file_people` (`interviewer_id`);--> statement-breakpoint
INSERT INTO `job_file_people`("job_file_id", "interviewer_id") SELECT s."job_file_id", s."interviewer_id" FROM `__job_file_people_stash` s WHERE EXISTS (SELECT 1 FROM `interviewers` i WHERE i."id" = s."interviewer_id") AND EXISTS (SELECT 1 FROM `job_files` f WHERE f."id" = s."job_file_id");--> statement-breakpoint
DROP TABLE `__job_file_people_stash`;
