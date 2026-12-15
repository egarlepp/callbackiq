ALTER TABLE `attempts` ADD `follow_up_of_attempt_id` text REFERENCES attempts(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `practice_sessions` ADD `plan` text;--> statement-breakpoint
ALTER TABLE `practice_sessions` ADD `debrief` text;--> statement-breakpoint
ALTER TABLE `questions` ADD `mock_follow_up` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `research_briefs` ADD `role_id` text REFERENCES roles(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `research_briefs` ADD `model` text;--> statement-breakpoint
ALTER TABLE `research_briefs` ADD `search_count` integer;