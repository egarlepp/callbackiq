CREATE TABLE `research_brief_additions` (
	`id` text PRIMARY KEY NOT NULL,
	`brief_id` text NOT NULL,
	`topics` text NOT NULL,
	`phrase` text,
	`markdown` text NOT NULL,
	`sources` text NOT NULL,
	`model` text,
	`search_count` integer,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`brief_id`) REFERENCES `research_briefs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `research_brief_additions_brief_idx` ON `research_brief_additions` (`brief_id`);--> statement-breakpoint
ALTER TABLE `companies` ADD `summary` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `founded` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `employees` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `ownership` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `ceo` text;--> statement-breakpoint
ALTER TABLE `research_briefs` ADD `details` text;