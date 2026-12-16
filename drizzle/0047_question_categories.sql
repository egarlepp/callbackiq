CREATE TABLE `question_work_categories` (
	`question_id` text NOT NULL,
	`category_id` text NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `work_categories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `question_work_categories_uq` ON `question_work_categories` (`question_id`,`category_id`);--> statement-breakpoint
CREATE INDEX `question_work_categories_category_idx` ON `question_work_categories` (`category_id`);--> statement-breakpoint
CREATE TABLE `work_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`color` text,
	`description` text,
	`aliases` text DEFAULT '[]' NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
