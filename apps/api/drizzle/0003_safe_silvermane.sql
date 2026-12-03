DROP TABLE `messages`;--> statement-breakpoint
ALTER TABLE `chats` ADD `provider` text;--> statement-breakpoint
ALTER TABLE `chats` ADD `model` text;--> statement-breakpoint
ALTER TABLE `chats` ADD `avatar_shape` integer;--> statement-breakpoint
ALTER TABLE `chats` ADD `avatar_colour` integer;