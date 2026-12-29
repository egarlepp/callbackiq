CREATE TABLE `library_proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`kind` text NOT NULL,
	`sentences` text NOT NULL,
	`fact_count` integer NOT NULL,
	`based_on_attempt_id` text,
	`role_id` text,
	`model` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `answer_library`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`based_on_attempt_id`) REFERENCES `attempts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_proposals_entry_uq` ON `library_proposals` (`entry_id`);