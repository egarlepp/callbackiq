ALTER TABLE `questions` ADD `theme` text;--> statement-breakpoint
ALTER TABLE `questions` ADD `asked_in` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `questions` ADD `tip` text;