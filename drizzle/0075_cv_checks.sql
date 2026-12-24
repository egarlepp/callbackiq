CREATE TABLE `cv_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`role_id` text NOT NULL,
	`cv_doc_id` text NOT NULL,
	`job_description_doc_id` text,
	`result` text NOT NULL,
	`model` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`cv_doc_id`) REFERENCES `source_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`job_description_doc_id`) REFERENCES `source_documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cv_checks_role_cv_uq` ON `cv_checks` (`role_id`,`cv_doc_id`);