CREATE TABLE `ai_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`feature` text NOT NULL,
	`run_key` text NOT NULL,
	`label` text NOT NULL,
	`href` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`message` text,
	`result_href` text,
	`finished_at` integer,
	`seen_at` integer
);
--> statement-breakpoint
CREATE INDEX `ai_runs_status_idx` ON `ai_runs` (`status`);--> statement-breakpoint
CREATE INDEX `ai_runs_key_idx` ON `ai_runs` (`run_key`);