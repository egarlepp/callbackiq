ALTER TABLE `facts` ADD `similar_to_id` text REFERENCES facts(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `facts` ADD `similar_score` real;--> statement-breakpoint
ALTER TABLE `facts` ADD `similar_kept` integer DEFAULT false NOT NULL;