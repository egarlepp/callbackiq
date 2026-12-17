CREATE TABLE `person_details` (
	`id` text PRIMARY KEY NOT NULL,
	`interviewer_id` text NOT NULL,
	`kind` text NOT NULL,
	`detail` text NOT NULL,
	`quote` text,
	`source_doc_id` text,
	`round_id` text,
	`at_ms` integer,
	`use_in_notes` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`interviewer_id`) REFERENCES `interviewers`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_doc_id`) REFERENCES `source_documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`round_id`) REFERENCES `interview_rounds`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `person_details_interviewer_idx` ON `person_details` (`interviewer_id`);--> statement-breakpoint
ALTER TABLE `source_documents` ADD `person_findings` text;