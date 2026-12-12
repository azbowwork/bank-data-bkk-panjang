CREATE TABLE `folder_links` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`target_folder_id` text NOT NULL,
	`google_drive_shortcut_id` text,
	`linked_by` text NOT NULL,
	`linked_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `folder_links_doc_target_idx` ON `folder_links` (`document_id`,`target_folder_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_activity_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text,
	`actor_email` text NOT NULL,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`details` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_activity_logs`("id", "actor_id", "actor_email", "action", "entity_type", "entity_id", "details", "created_at") SELECT "id", "actor_id", "actor_email", "action", "entity_type", "entity_id", "details", "created_at" FROM `activity_logs`;--> statement-breakpoint
DROP TABLE `activity_logs`;--> statement-breakpoint
ALTER TABLE `__new_activity_logs` RENAME TO `activity_logs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_assessment_items` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	`category` text DEFAULT 'umum' NOT NULL,
	`max_score` integer DEFAULT 100 NOT NULL,
	`current_score` integer,
	`assessment_status` text DEFAULT 'belum_dinilai' NOT NULL,
	`evaluator_notes` text,
	`evaluated_by` text,
	`evaluated_at` text
);
--> statement-breakpoint
INSERT INTO `__new_assessment_items`("id", "code", "title", "category", "max_score", "current_score", "assessment_status", "evaluator_notes", "evaluated_by", "evaluated_at") SELECT "id", "code", "title", "category", "max_score", "current_score", "assessment_status", "evaluator_notes", "evaluated_by", "evaluated_at" FROM `assessment_items`;--> statement-breakpoint
DROP TABLE `assessment_items`;--> statement-breakpoint
ALTER TABLE `__new_assessment_items` RENAME TO `assessment_items`;--> statement-breakpoint
CREATE TABLE `__new_document_assessment_links` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`assessment_item_id` text NOT NULL,
	`linked_by` text NOT NULL,
	`linked_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_document_assessment_links`("id", "document_id", "assessment_item_id", "linked_by", "linked_at") SELECT "id", "document_id", "assessment_item_id", "linked_by", "linked_at" FROM `document_assessment_links`;--> statement-breakpoint
DROP TABLE `document_assessment_links`;--> statement-breakpoint
ALTER TABLE `__new_document_assessment_links` RENAME TO `document_assessment_links`;--> statement-breakpoint
CREATE UNIQUE INDEX `doc_assessment_links_unique_idx` ON `document_assessment_links` (`document_id`,`assessment_item_id`);--> statement-breakpoint
CREATE TABLE `__new_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`file_size_bytes` integer DEFAULT 0 NOT NULL,
	`google_drive_file_id` text NOT NULL,
	`google_drive_view_link` text,
	`folder_id` text NOT NULL,
	`uploaded_by` text NOT NULL,
	`created_by_label` text NOT NULL,
	`verification_status` text DEFAULT 'menunggu' NOT NULL,
	`verification_notes` text,
	`verified_by` text,
	`verified_at` text,
	`delete_requested` integer DEFAULT 0 NOT NULL,
	`delete_requested_by` text,
	`delete_requested_at` text,
	`is_archived` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text
);
--> statement-breakpoint
INSERT INTO `__new_documents`("id", "title", "file_name", "mime_type", "file_size_bytes", "google_drive_file_id", "google_drive_view_link", "folder_id", "uploaded_by", "created_by_label", "verification_status", "verification_notes", "verified_by", "verified_at", "delete_requested", "delete_requested_by", "delete_requested_at", "is_archived", "created_at", "updated_at") SELECT "id", "title", "file_name", "mime_type", "file_size_bytes", "google_drive_file_id", "google_drive_view_link", "folder_id", "uploaded_by", "created_by_label", "verification_status", "verification_notes", "verified_by", "verified_at", "delete_requested", "delete_requested_by", "delete_requested_at", "is_archived", "created_at", "updated_at" FROM `documents`;--> statement-breakpoint
DROP TABLE `documents`;--> statement-breakpoint
ALTER TABLE `__new_documents` RENAME TO `documents`;--> statement-breakpoint
CREATE TABLE `__new_external_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`share_token` text NOT NULL,
	`expires_at` text,
	`is_revoked` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_external_shares`("id", "target_type", "target_id", "share_token", "expires_at", "is_revoked", "created_by", "created_at") SELECT "id", "target_type", "target_id", "share_token", "expires_at", "is_revoked", "created_by", "created_at" FROM `external_shares`;--> statement-breakpoint
DROP TABLE `external_shares`;--> statement-breakpoint
ALTER TABLE `__new_external_shares` RENAME TO `external_shares`;--> statement-breakpoint
CREATE UNIQUE INDEX `external_shares_share_token_unique` ON `external_shares` (`share_token`);--> statement-breakpoint
CREATE TABLE `__new_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`category` text DEFAULT 'master_data' NOT NULL,
	`parent_id` text,
	`google_drive_folder_id` text NOT NULL,
	`is_locked` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_folders`("id", "name", "category", "parent_id", "google_drive_folder_id", "is_locked", "created_by", "created_at") SELECT "id", "name", "category", "parent_id", "google_drive_folder_id", "is_locked", "created_by", "created_at" FROM `folders`;--> statement-breakpoint
DROP TABLE `folders`;--> statement-breakpoint
ALTER TABLE `__new_folders` RENAME TO `folders`;--> statement-breakpoint
DROP INDEX "doc_assessment_links_unique_idx";--> statement-breakpoint
DROP INDEX "external_shares_share_token_unique";--> statement-breakpoint
DROP INDEX "folder_links_doc_target_idx";--> statement-breakpoint
DROP INDEX "users_email_unique";--> statement-breakpoint
ALTER TABLE `users` ALTER COLUMN "name" TO "name" text NOT NULL DEFAULT '';--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
ALTER TABLE `users` ADD `roles_json` text;