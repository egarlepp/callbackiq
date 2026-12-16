CREATE TABLE `word_fixes` (
	`id` text PRIMARY KEY NOT NULL,
	`heard` text NOT NULL,
	`replacement` text NOT NULL,
	`company_id` text,
	`capitalized` integer DEFAULT false NOT NULL,
	`seen_in` integer DEFAULT 1 NOT NULL,
	`last_doc_id` text,
	`trusted` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `word_fixes_heard_idx` ON `word_fixes` (`heard`);--> statement-breakpoint
ALTER TABLE `source_documents` ADD `fixes_applied` text;