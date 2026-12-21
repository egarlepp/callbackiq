CREATE TABLE `user_rubrics` (
	`id` text PRIMARY KEY NOT NULL,
	`rubric_id` text NOT NULL,
	`version` integer NOT NULL,
	`based_on_version` integer NOT NULL,
	`body` text NOT NULL,
	`note` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_rubrics_id_version_uq` ON `user_rubrics` (`rubric_id`,`version`);