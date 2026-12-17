CREATE TABLE `ai_last_runs` (
	`run_key` text PRIMARY KEY NOT NULL,
	`feature` text NOT NULL,
	`status` text NOT NULL,
	`finished_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `companies` ADD `found_details` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `found_details_at` integer;--> statement-breakpoint
INSERT OR REPLACE INTO `ai_last_runs` (`run_key`, `feature`, `status`, `finished_at`)
SELECT `run_key`, `feature`, `status`, MAX(`finished_at`) FROM `ai_runs` WHERE `status` IN ('done', 'failed') AND `finished_at` IS NOT NULL GROUP BY `run_key`;--> statement-breakpoint
INSERT OR IGNORE INTO `ai_last_runs` (`run_key`, `feature`, `status`, `finished_at`)
SELECT 'research-company:' || `company_id`, 'research-company', 'done', MAX(`created_at`) FROM `research_briefs` GROUP BY `company_id`;
