ALTER TABLE `lessons` ADD `check_kind` text;--> statement-breakpoint
ALTER TABLE `lessons` ADD `kept_when` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `lessons` ADD `missed_when` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `lessons` ADD `applies_to` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `lessons` ADD `check_on` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `source_documents` ADD `lesson_check` text;