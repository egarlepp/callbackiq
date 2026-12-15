ALTER TABLE `companies` ADD `website` text;--> statement-breakpoint
ALTER TABLE `interviewers` ADD `team` text;--> statement-breakpoint
ALTER TABLE `interviewers` ADD `linkedin_url` text;--> statement-breakpoint
UPDATE `companies` SET `website` = (
	SELECT `r`.`company_url` FROM `roles` `r`
	WHERE `r`.`company_id` = `companies`.`id` AND `r`.`company_url` IS NOT NULL
	ORDER BY `r`.`created_at` DESC LIMIT 1
) WHERE `website` IS NULL;
