ALTER TABLE `question_sources` ADD `company_id` text REFERENCES companies(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `questions` ADD `regions` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `questions` ADD `prep_status` text;