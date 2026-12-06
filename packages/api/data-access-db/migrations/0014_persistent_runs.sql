ALTER TABLE `run_items` ADD `cleared_by` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `persistent` integer DEFAULT false NOT NULL;