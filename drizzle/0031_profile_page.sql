CREATE TABLE `user_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`headline` text,
	`location` text,
	`regions` text DEFAULT '[]' NOT NULL,
	`target_role` text,
	`about` text,
	`photo_file_id` text,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	FOREIGN KEY (`photo_file_id`) REFERENCES `encrypted_files`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `facts` ADD `proof_label` text;--> statement-breakpoint
ALTER TABLE `facts` ADD `proof_new` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `facts` SET `proof_label` = substr(`text`, 1, instr(`text`, ': ') - 1)
WHERE `proof_label` IS NULL
  AND instr(`text`, ': ') BETWEEN 3 AND 61
  AND `source_doc_id` IN (SELECT `id` FROM `source_documents` WHERE `kind` = 'answers' AND `format` = 'html');
