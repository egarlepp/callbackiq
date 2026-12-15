ALTER TABLE `attempts` ADD `long_pauses` integer;--> statement-breakpoint
ALTER TABLE `attempts` ADD `transcript_source` text;--> statement-breakpoint
ALTER TABLE `attempts` ADD `transcriber` text;--> statement-breakpoint
ALTER TABLE `attempts` ADD `scored_model` text;--> statement-breakpoint
UPDATE `attempts` SET `transcript_source` = 'imported' WHERE `transcript` IS NOT NULL AND `audio_file_id` IS NULL;