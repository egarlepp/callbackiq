CREATE TABLE `round_playbooks` (
	`kind` text PRIMARY KEY NOT NULL,
	`playbook` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `hiring_steps` ADD `requirements` text;