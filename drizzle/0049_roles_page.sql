CREATE TABLE `role_work_categories` (
	`role_profile_id` text NOT NULL,
	`category_id` text NOT NULL,
	`weight` text DEFAULT 'core' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`role_profile_id`) REFERENCES `role_profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `work_categories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_work_categories_uq` ON `role_work_categories` (`role_profile_id`,`category_id`);--> statement-breakpoint
CREATE INDEX `role_work_categories_category_idx` ON `role_work_categories` (`category_id`);--> statement-breakpoint
ALTER TABLE `roles` ADD `role_profile_id` text REFERENCES role_profiles(id) ON DELETE set null;--> statement-breakpoint
UPDATE `roles` SET `role_profile_id` = (SELECT `rp`.`id` FROM `role_profiles` `rp` WHERE lower(`rp`.`name`) = lower(json_extract(`roles`.`sheet_profile`, '$.role.name')) LIMIT 1) WHERE `sheet_profile` IS NOT NULL;
