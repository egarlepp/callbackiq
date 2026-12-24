CREATE TABLE `negotiation_practices` (
	`id` text PRIMARY KEY NOT NULL,
	`offer_id` text NOT NULL,
	`kind` text NOT NULL,
	`manner` text NOT NULL,
	`shared` text,
	`sent_to` text,
	`turns` text NOT NULL,
	`over` integer DEFAULT false NOT NULL,
	`ended_at` integer,
	`checks` text DEFAULT '[]' NOT NULL,
	`debrief` text,
	`line_kept` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`offer_id`) REFERENCES `offers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `negotiation_practices_offer_idx` ON `negotiation_practices` (`offer_id`);