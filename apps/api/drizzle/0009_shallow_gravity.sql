CREATE TABLE `mcp_servers` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`auth_kind` text NOT NULL,
	`ciphertext` text,
	`iv` text,
	`hint` text,
	`client_id` text,
	`client_secret` text,
	`token_url` text,
	`verifier` text,
	`access_token` text,
	`access_expires_at` integer,
	`status` text DEFAULT 'connected' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_servers_user_url_idx` ON `mcp_servers` (`user_id`,`url`);