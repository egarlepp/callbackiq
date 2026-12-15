CREATE TABLE `cheat_sheets` (
	`id` text PRIMARY KEY NOT NULL,
	`round_id` text NOT NULL,
	`mode` text NOT NULL,
	`content` text NOT NULL,
	`sources` text NOT NULL,
	`research` text,
	`research_at` integer,
	`previous` text,
	`model` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cheat_sheets_round_uq` ON `cheat_sheets` (`round_id`);--> statement-breakpoint
ALTER TABLE `interviewers` ADD `profile` text;--> statement-breakpoint
ALTER TABLE `interviewers` ADD `profile_at` integer;