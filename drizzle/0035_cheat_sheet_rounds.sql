ALTER TABLE `cheat_sheets` ADD `hiring_step_id` text REFERENCES hiring_steps(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `cheat_sheets_step_idx` ON `cheat_sheets` (`hiring_step_id`);