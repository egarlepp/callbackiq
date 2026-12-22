CREATE TABLE `job_links` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`note` text,
	`frameable` integer,
	`hiring_step_id` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`hiring_step_id`) REFERENCES `hiring_steps`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `job_links_role_idx` ON `job_links` (`role_id`);--> statement-breakpoint
CREATE INDEX `job_links_step_idx` ON `job_links` (`hiring_step_id`);