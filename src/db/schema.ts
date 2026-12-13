import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  role: text("role").notNull().default("pegawai"),
  rolesJson: text("roles_json"),
  timker: text("timker"),
  crossTeamAccess: integer("cross_team_access").notNull().default(0),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull(),
  lastLoginAt: text("last_login_at"),
});

export const folders = sqliteTable("folders", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull().default("master_data"),
  parentId: text("parent_id"),
  googleDriveFolderId: text("google_drive_folder_id").notNull(),
  isLocked: integer("is_locked").notNull().default(0),
  isArchived: integer("is_archived").notNull().default(0),
  archivedAt: text("archived_at"),
  archivedBy: text("archived_by"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const documents = sqliteTable("documents", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSizeBytes: integer("file_size_bytes").notNull().default(0),
  googleDriveFileId: text("google_drive_file_id").notNull(),
  googleDriveViewLink: text("google_drive_view_link"),
  folderId: text("folder_id").notNull(),
  uploadedBy: text("uploaded_by").notNull(),
  createdByLabel: text("created_by_label").notNull(),
  verificationStatus: text("verification_status").notNull().default("menunggu"),
  verificationNotes: text("verification_notes"),
  verifiedBy: text("verified_by"),
  verifiedAt: text("verified_at"),
  deleteRequested: integer("delete_requested").notNull().default(0),
  deleteRequestedBy: text("delete_requested_by"),
  deleteRequestedAt: text("delete_requested_at"),
  isArchived: integer("is_archived").notNull().default(0),
  archivedAt: text("archived_at"),
  archivedBy: text("archived_by"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at"),
});

export const assessmentItems = sqliteTable("assessment_items", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  title: text("title").notNull(),
  category: text("category").notNull().default("umum"),
  maxScore: integer("max_score").notNull().default(100),
  currentScore: integer("current_score"),
  assessmentStatus: text("assessment_status").notNull().default("belum_dinilai"),
  evaluatorNotes: text("evaluator_notes"),
  evaluatedBy: text("evaluated_by"),
  evaluatedAt: text("evaluated_at"),
  createdAt: text("created_at").notNull(),
});

export const documentAssessmentLinks = sqliteTable(
  "document_assessment_links",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    assessmentItemId: text("assessment_item_id")
      .notNull()
      .references(() => assessmentItems.id, { onDelete: "cascade" }),
    linkedBy: text("linked_by").notNull(),
    linkedAt: text("linked_at").notNull(),
  },
  (table) => [
    uniqueIndex("doc_assessment_unique_idx").on(
      table.documentId,
      table.assessmentItemId
    ),
  ]
);

export const folderLinks = sqliteTable(
  "folder_links",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    targetFolderId: text("target_folder_id")
      .notNull()
      .references(() => folders.id, { onDelete: "cascade" }),
    googleDriveShortcutId: text("google_drive_shortcut_id"),
    linkedBy: text("linked_by").notNull(),
    linkedAt: text("linked_at").notNull(),
  },
  (table) => [
    uniqueIndex("folder_links_doc_target_idx").on(
      table.documentId,
      table.targetFolderId
    ),
  ]
);

export const externalShares = sqliteTable("external_shares", {
  id: text("id").primaryKey(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  shareToken: text("share_token").notNull().unique(),
  expiresAt: text("expires_at"),
  isRevoked: integer("is_revoked").notNull().default(0),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const activityLogs = sqliteTable("activity_logs", {
  id: text("id").primaryKey(),
  actorId: text("actor_id"),
  actorEmail: text("actor_email").notNull(),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  details: text("details"),
  createdAt: text("created_at").notNull(),
});