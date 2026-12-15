DROP INDEX `answer_library_question_uq`;--> statement-breakpoint
ALTER TABLE `answer_library` ADD `methodology` text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `answer_library_question_method_uq` ON `answer_library` (`question_id`,`methodology`);--> statement-breakpoint
DROP INDEX `human_grades_attempt_uq`;--> statement-breakpoint
ALTER TABLE `human_grades` ADD `methodology` text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `human_grades_attempt_method_uq` ON `human_grades` (`attempt_id`,`methodology`);--> statement-breakpoint
ALTER TABLE `attempts` ADD `methodology` text;--> statement-breakpoint
ALTER TABLE `calibration_runs` ADD `methodology` text;--> statement-breakpoint
ALTER TABLE `calibration_runs` ADD `rubric_versions` text;--> statement-breakpoint
ALTER TABLE `practice_sessions` ADD `methodology` text;--> statement-breakpoint
ALTER TABLE `question_sources` ADD `context` text;--> statement-breakpoint
ALTER TABLE `stories` ADD `headline` text;