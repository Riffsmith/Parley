import { sql } from "drizzle-orm";
import type { DiagramDocument, DiagramOperation } from "@parley/shared";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

// Users store the normalized (trimmed, lower-cased) email. The unique
// constraint plus the normalization check constraint enforce case-insensitive
// email uniqueness at the database level, including concurrent registrations.
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("users_email_unique").on(table.email),
    check(
      "users_email_normalized_check",
      sql`${table.email} = lower(btrim(${table.email}))`,
    ),
    check(
      "users_display_name_check",
      sql`length(btrim(${table.displayName})) > 0`,
    ),
  ],
);

// Sessions store only the SHA-256 hash of the opaque cookie token. Rows are
// deleted on logout or expiry; the raw bearer token never reaches PostgreSQL.
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
  },
  (table) => [
    unique("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

// Workspaces name their owner explicitly. Ownership is never duplicated into a
// second source of truth: workspace_memberships always includes the owner so a
// single membership check covers access, while role is derived from owner_id.
export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "workspaces_name_check",
      sql`length(btrim(${table.name})) between 1 and 120`,
    ),
    index("workspaces_owner_id_idx").on(table.ownerId),
  ],
);

export const workspaceMemberships = pgTable(
  "workspace_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("workspace_memberships_workspace_user_unique").on(
      table.workspaceId,
      table.userId,
    ),
    index("workspace_memberships_user_id_idx").on(table.userId),
  ],
);

// Diagrams store the current graph as JSONB plus a server-managed integer
// version. The initial document is valid and empty; editing arrives in S3.
export const diagrams = pgTable(
  "diagrams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    document: jsonb("document").$type<DiagramDocument>().notNull(),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "diagrams_name_check",
      sql`length(btrim(${table.name})) between 1 and 120`,
    ),
    check("diagrams_version_check", sql`${table.version} >= 1`),
    check(
      "diagrams_document_object_check",
      sql`jsonb_typeof(${table.document}) = 'object'`,
    ),
    index("diagrams_workspace_id_idx").on(table.workspaceId),
    index("diagrams_created_by_idx").on(table.createdBy),
  ],
);

export const diagramOperationReceipts = pgTable(
  "diagram_operation_receipts",
  {
    diagramId: uuid("diagram_id")
      .notNull()
      .references(() => diagrams.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    opId: text("op_id").notNull(),
    operation: jsonb("operation").$type<DiagramOperation>().notNull(),
    version: integer("version").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.diagramId, table.actorId, table.opId] }),
  ],
);

// Contextual comment threads (S8A). Threads and replies are separate
// relational records scoped to one diagram — never diagram JSONB, operation
// receipts or presence. anchor_* columns snapshot the anchored element's
// stable id and current label at creation so the discussion stays retrievable
// and identifiable after the element is deleted; nothing ever deletes or
// re-points a thread when its element disappears.
export const diagramThreads = pgTable(
  "diagram_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    diagramId: uuid("diagram_id")
      .notNull()
      .references(() => diagrams.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    anchorKind: text("anchor_kind").notNull(),
    anchorId: text("anchor_id").notNull(),
    anchorLabel: text("anchor_label").notNull(),
    // The thread's opening message; replies live in diagram_thread_replies.
    body: text("body").notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    resolvedBy: uuid("resolved_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "diagram_threads_anchor_kind_check",
      sql`${table.anchorKind} in ('node', 'edge')`,
    ),
    // Anchor ids are exact graph element ids (never trimmed); labels may be
    // empty because node labels can be empty in the v1 document contract.
    check(
      "diagram_threads_anchor_id_check",
      sql`length(${table.anchorId}) between 1 and 128`,
    ),
    check(
      "diagram_threads_anchor_label_check",
      sql`length(${table.anchorLabel}) <= 200`,
    ),
    // Bodies are trimmed application-side; the check mirrors that rule.
    check(
      "diagram_threads_body_check",
      sql`length(btrim(${table.body})) between 1 and 2000`,
    ),
    index("diagram_threads_diagram_id_idx").on(table.diagramId),
  ],
);

// Named diagram revisions (S9A). Each row is an immutable snapshot of the
// diagram's committed document at one committed version, captured inside the
// shared diagram write lock so the JSONB body and its version can never come
// from different commits. Nothing ever updates or deletes a revision row in
// place; later graph edits cannot mutate a stored snapshot.
export const diagramRevisions = pgTable(
  "diagram_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    diagramId: uuid("diagram_id")
      .notNull()
      .references(() => diagrams.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    // The committed diagrams.version captured with document; document.version
    // inside the JSONB equals this column by construction.
    version: integer("version").notNull(),
    document: jsonb("document").$type<DiagramDocument>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "diagram_revisions_name_check",
      sql`length(btrim(${table.name})) between 1 and 120`,
    ),
    check("diagram_revisions_version_check", sql`${table.version} >= 1`),
    check(
      "diagram_revisions_document_object_check",
      sql`jsonb_typeof(${table.document}) = 'object'`,
    ),
    // Supports diagram_decisions' composite foreign key on (revision_id,
    // diagram_id); id alone is already the primary key, diagram_id pairs with
    // it so the referenced pair is unique and every revision belongs to
    // exactly one diagram.
    unique("diagram_revisions_id_diagram_id_unique").on(
      table.id,
      table.diagramId,
    ),
    index("diagram_revisions_diagram_id_idx").on(table.diagramId),
  ],
);

// Decision notes (S10A). Short-lived records attached to a diagram, separate
// from threads, receipts and diagram JSONB. revision_id optionally links a
// decision to a diagram_revisions snapshot; the composite foreign key on
// (revision_id, diagram_id) guarantees the revision belongs to the same
// diagram (with MATCH SIMPLE a NULL revision_id skips the check). The author
// is restrict-deleted so a decision never outlives its author silently.
export const diagramDecisions = pgTable(
  "diagram_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    diagramId: uuid("diagram_id")
      .notNull()
      .references(() => diagrams.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // Both fields are trimmed application-side; the checks mirror that rule
    // and bound them per the shared decisionLimits contract.
    title: text("title").notNull(),
    explanation: text("explanation").notNull(),
    revisionId: uuid("revision_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "diagram_decisions_title_check",
      sql`length(btrim(${table.title})) between 1 and 120`,
    ),
    check(
      "diagram_decisions_explanation_check",
      sql`length(btrim(${table.explanation})) between 1 and 2000`,
    ),
    index("diagram_decisions_diagram_id_idx").on(table.diagramId),
    foreignKey({
      name: "diagram_decisions_revision_id_diagram_id_fk",
      columns: [table.revisionId, table.diagramId],
      foreignColumns: [diagramRevisions.id, diagramRevisions.diagramId],
    }).onDelete("cascade"),
  ],
);

export const diagramThreadReplies = pgTable(
  "diagram_thread_replies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => diagramThreads.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "diagram_thread_replies_body_check",
      sql`length(btrim(${table.body})) between 1 and 2000`,
    ),
    index("diagram_thread_replies_thread_id_idx").on(table.threadId),
  ],
);
