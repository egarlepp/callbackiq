ALTER TABLE `interview_rounds` ADD `prep_questions` text;--> statement-breakpoint
ALTER TABLE `interview_rounds` ADD `prep_questions_at` integer;--> statement-breakpoint
ALTER TABLE `source_documents` ADD `round_id` text REFERENCES interview_rounds(id) ON UPDATE no action ON DELETE set null;