ALTER TABLE `calibration_runs` ADD `rubric_results` text;--> statement-breakpoint
ALTER TABLE `calibration_runs` ADD `skipped_answers` integer DEFAULT 0 NOT NULL;