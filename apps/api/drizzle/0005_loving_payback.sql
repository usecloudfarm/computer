CREATE TABLE `task_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`agent_title` text NOT NULL,
	`agent_shape` integer,
	`agent_colour` integer,
	`cron` text NOT NULL,
	`description` text NOT NULL,
	`instructions` text NOT NULL,
	`schedule_ref` text,
	`next_run_at` integer,
	`last_run_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_schedules_user_id_idx` ON `task_schedules` (`user_id`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`agent_id` text NOT NULL,
	`agent_title` text NOT NULL,
	`agent_shape` integer,
	`agent_colour` integer,
	`schedule_id` text,
	`description` text NOT NULL,
	`instructions` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`outcome` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tasks_user_id_idx` ON `tasks` (`user_id`);--> statement-breakpoint
CREATE INDEX `tasks_user_status_idx` ON `tasks` (`user_id`,`status`);