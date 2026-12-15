PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cheat_sheets` (
	`id` text PRIMARY KEY NOT NULL,
	`round_id` text,
	`role_id` text,
	`company_id` text,
	`title` text,
	`meeting_date` text,
	`original_file_id` text,
	`mode` text NOT NULL,
	`content` text NOT NULL,
	`sources` text NOT NULL,
	`research` text,
	`research_at` integer,
	`previous` text,
	`model` text,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`original_file_id`) REFERENCES `encrypted_files`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_cheat_sheets`("id", "round_id", "role_id", "mode", "content", "sources", "research", "research_at", "previous", "model", "created_at", "updated_at") SELECT cs."id", cs."round_id", (SELECT r."role_id" FROM `interview_rounds` r WHERE r."id" = cs."round_id"), cs."mode", cs."content", cs."sources", cs."research", cs."research_at", cs."previous", cs."model", cs."created_at", cs."updated_at" FROM `cheat_sheets` cs;--> statement-breakpoint
DROP TABLE `cheat_sheets`;--> statement-breakpoint
ALTER TABLE `__new_cheat_sheets` RENAME TO `cheat_sheets`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `cheat_sheets_round_uq` ON `cheat_sheets` (`round_id`);--> statement-breakpoint
CREATE INDEX `cheat_sheets_role_idx` ON `cheat_sheets` (`role_id`);--> statement-breakpoint
CREATE INDEX `cheat_sheets_company_idx` ON `cheat_sheets` (`company_id`);