CREATE TABLE `asked_together` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `question_sources` ADD `asked_together_id` text REFERENCES asked_together(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `question_sources` ADD `asked_order` integer;--> statement-breakpoint
ALTER TABLE `question_sources` ADD `not_together` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `question_sources_together_idx` ON `question_sources` (`asked_together_id`);--> statement-breakpoint
UPDATE `question_sources` SET `asked_order` = (SELECT count(*) FROM `question_sources` AS `earlier` WHERE `earlier`.`source_doc_id` = `question_sources`.`source_doc_id` AND (`earlier`.`created_at` < `question_sources`.`created_at` OR (`earlier`.`created_at` = `question_sources`.`created_at` AND `earlier`.`rowid` <= `question_sources`.`rowid`))) WHERE `source_doc_id` IS NOT NULL;
