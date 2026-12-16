ALTER TABLE `asked_back` ADD `origin` text DEFAULT 'mine' NOT NULL;--> statement-breakpoint
ALTER TABLE `asked_back` ADD `asked_as` text;--> statement-breakpoint
ALTER TABLE `asked_back` ADD `answered_by` text;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `live_used_at` integer;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `could_have_asked` text;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `question_matches` text;