ALTER TABLE `chats` ADD `last_reply` text;--> statement-breakpoint
ALTER TABLE `chats` ADD `awaiting_reply` integer DEFAULT false NOT NULL;