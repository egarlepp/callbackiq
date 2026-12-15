ALTER TABLE `job_files` ADD `hiring_step_id` text REFERENCES hiring_steps(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `job_files` ADD `interviewer_id` text REFERENCES interviewers(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `job_files_step_idx` ON `job_files` (`hiring_step_id`);