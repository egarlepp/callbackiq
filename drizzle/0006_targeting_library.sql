CREATE TABLE `role_question_targets` (
	`role_id` text NOT NULL,
	`question_id` text NOT NULL,
	`relevance` integer NOT NULL,
	`competencies` text DEFAULT '[]' NOT NULL,
	`predicted` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_question_targets_uq` ON `role_question_targets` (`role_id`,`question_id`);--> statement-breakpoint
CREATE INDEX `role_question_targets_question_idx` ON `role_question_targets` (`question_id`);--> statement-breakpoint
ALTER TABLE `answer_library` ADD `status` text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE `answer_library` ADD `origin` text DEFAULT 'attempt' NOT NULL;--> statement-breakpoint
ALTER TABLE `answer_library` ADD `source_doc_id` text REFERENCES source_documents(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `answer_library` ADD `verified_at` integer;--> statement-breakpoint
ALTER TABLE `answer_library` ADD `drill_ease` real DEFAULT 2.5 NOT NULL;--> statement-breakpoint
ALTER TABLE `answer_library` ADD `drill_due_at` integer;--> statement-breakpoint
ALTER TABLE `answer_library` ADD `drill_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `roles` ADD `jd_analysis` text;--> statement-breakpoint
ALTER TABLE `roles` ADD `analyzed_at` integer;--> statement-breakpoint
ALTER TABLE `roles` ADD `analyzed_model` text;--> statement-breakpoint
ALTER TABLE `source_documents` ADD `answer_import` text;