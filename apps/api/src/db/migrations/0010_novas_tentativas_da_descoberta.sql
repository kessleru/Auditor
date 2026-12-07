ALTER TABLE `discovery_runs` ADD `attempt` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `discovery_runs` ADD `not_before` integer;