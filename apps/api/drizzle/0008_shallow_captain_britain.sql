CREATE TABLE `oauth_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`client_id` text NOT NULL,
	`ciphertext` text NOT NULL,
	`iv` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `oauth_clients_user_provider_idx` ON `oauth_clients` (`user_id`,`provider`);--> statement-breakpoint
ALTER TABLE `integrations` ADD `access_token` text;--> statement-breakpoint
ALTER TABLE `integrations` ADD `access_expires_at` integer;