CREATE TABLE `role_likely_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`role_key` text NOT NULL,
	`role_label` text NOT NULL,
	`round_key` text NOT NULL,
	`round_label` text NOT NULL,
	`question` text NOT NULL,
	`question_key` text NOT NULL,
	`question_id` text,
	`company_id` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_likely_questions_uq` ON `role_likely_questions` (`role_key`,`round_key`,`question_key`);--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `likely` text;