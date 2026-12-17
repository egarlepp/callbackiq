CREATE TABLE `speech_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`kind` text NOT NULL,
	`engine` text NOT NULL,
	`model` text NOT NULL,
	`status` text NOT NULL,
	`audio_seconds` real,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `speech_runs_created_idx` ON `speech_runs` (`created_at`);--> statement-breakpoint
CREATE INDEX `speech_runs_kind_idx` ON `speech_runs` (`kind`);