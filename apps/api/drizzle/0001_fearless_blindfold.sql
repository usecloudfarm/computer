ALTER TABLE `chats` ADD `peer_kind` text DEFAULT 'person' NOT NULL;--> statement-breakpoint
ALTER TABLE `chats` ADD `peer_image` text;