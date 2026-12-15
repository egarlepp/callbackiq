CREATE TABLE `ask_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`why` text,
	`theme` text,
	`role_tags` text DEFAULT '[]' NOT NULL,
	`company_id` text,
	`audiences` text DEFAULT '[]' NOT NULL,
	`stages` text DEFAULT '[]' NOT NULL,
	`origin` text DEFAULT 'mine' NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `ask_questions_company_idx` ON `ask_questions` (`company_id`);--> statement-breakpoint
CREATE TABLE `asked_back` (
	`id` text PRIMARY KEY NOT NULL,
	`round_id` text NOT NULL,
	`ask_question_id` text,
	`question` text NOT NULL,
	`question_key` text NOT NULL,
	`answer` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ask_question_id`) REFERENCES `ask_questions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asked_back_round_key_uq` ON `asked_back` (`round_id`,`question_key`);--> statement-breakpoint
CREATE INDEX `asked_back_question_idx` ON `asked_back` (`ask_question_id`);