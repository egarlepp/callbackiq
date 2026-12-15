CREATE TABLE `hiring_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text,
	`name` text NOT NULL,
	`who` text,
	`format` text,
	`minutes` integer,
	`notes` text,
	`is_final` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`skip_reason` text,
	`interview_round_id` text,
	`source` text DEFAULT 'mine' NOT NULL,
	`source_quote` text,
	`source_label` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`interview_round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `hiring_steps_role_idx` ON `hiring_steps` (`role_id`,`position`);--> statement-breakpoint
CREATE UNIQUE INDEX `hiring_steps_round_uq` ON `hiring_steps` (`interview_round_id`);--> statement-breakpoint
ALTER TABLE `roles` ADD `process_proposal` text;--> statement-breakpoint
ALTER TABLE `roles` ADD `process_proposal_at` integer;