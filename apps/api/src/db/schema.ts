import { sql } from "drizzle-orm";
import type { DiagramDocument, DiagramOperation } from "@parley/shared";
import {
  check,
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
