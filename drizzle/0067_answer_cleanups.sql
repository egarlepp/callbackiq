CREATE TABLE `answer_cleanups` (
	`id` text PRIMARY KEY NOT NULL,
	`attempt_id` text NOT NULL,
	`methodology` text DEFAULT 'classic' NOT NULL,
	`sentences` text NOT NULL,
	`key_points` text NOT NULL,
	`changes` text NOT NULL,
	`model` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `attempts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `answer_cleanups_attempt_method_uq` ON `answer_cleanups` (`attempt_id`,`methodology`);