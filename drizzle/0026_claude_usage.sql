CREATE TABLE `claude_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`feature` text NOT NULL,
	`model` text NOT NULL,
	`served_model` text,
	`status` text NOT NULL,
	`requests` integer DEFAULT 1 NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`cache_write_tokens` integer DEFAULT 0 NOT NULL,
	`web_searches` integer DEFAULT 0 NOT NULL,
	`cost_usd` real,
	`price_version` text NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`role_id` text,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `claude_usage_created_idx` ON `claude_usage` (`created_at`);--> statement-breakpoint
CREATE INDEX `claude_usage_feature_idx` ON `claude_usage` (`feature`);