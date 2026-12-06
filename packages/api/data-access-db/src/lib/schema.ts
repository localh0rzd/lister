import { sql } from 'drizzle-orm';
import {
  blob,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { ListColour, ListIconName } from '@lister/shared/domain';

/**
 * Instance-wide key/value settings (e.g. markers for one-off startup work).
 */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** An account (design §2.3). Usernames are unique ignoring case. */
export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    username: text('username').notNull(),
    displayName: text('display_name').notNull(),
    /** `argon2id$…` as written by `hashPassword()` in @lister/api/feature-auth. */
    passwordHash: text('password_hash').notNull(),
    isAdmin: integer('is_admin', { mode: 'boolean' }).notNull().default(false),
    mustChangePassword: integer('must_change_password', { mode: 'boolean' })
      .notNull()
      .default(false),
    /** Suggested to others who add members to a space (D27); off until the user opts in. */
    visibleToOthers: integer('visible_to_others', { mode: 'boolean' })
      .notNull()
      .default(false),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [uniqueIndex('users_username').on(sql`lower(${table.username})`)],
);

/**
 * A sign-in. `id` is the SHA-256 of the cookie's token, so a leaked database can't be used to
 * sign in. Times are epoch milliseconds.
 */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('sessions_user').on(table.userId)],
);

/**
 * A one-time registration token an admin handed out (D23). `token` is 12 characters A–Z/0–9. The
 * row is deleted when the token is used, removed or purged after it expired. Times are epoch
 * milliseconds.
 */
export const registrationTokens = sqliteTable(
  'registration_tokens',
  {
    token: text('token').primaryKey(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [index('registration_tokens_expires').on(table.expiresAt)],
);

/**
 * A passkey (WebAuthn credential) of a user. `id` is the credential id (base64url), which is
 * unique across users. `transports` is a JSON array of strings. Times are epoch milliseconds.
 */
export const passkeys = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    publicKey: blob('public_key', { mode: 'buffer' }).notNull(),
    counter: integer('counter').notNull(),
    transports: text('transports').notNull().default('[]'),
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
    lastUsedAt: integer('last_used_at'),
  },
  (table) => [index('passkeys_user').on(table.userId)],
);

/** A space owns lists and runs. `version` is its change counter (design §4.2). */
export const spaces = sqliteTable('spaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** A user's own space (D14): created with the account, deleted with it, never shared. */
  personal: integer('personal', { mode: 'boolean' }).notNull().default(false),
  version: integer('version').notNull().default(0),
  /**
   * The purge point (D15): the version the daily purge moved the space to when it deleted rows
   * for good. A client that last synced before it may still hold purged rows, so its pull is a
   * full snapshot.
   */
  purgedVersion: integer('purged_version').notNull().default(0),
  /**
   * Names the history the space's versions belong to. `restore-backup` replaces it, so a device
   * that synced before the restore (its pull names the old timeline) always gets a snapshot,
   * whatever versions it holds.
   */
  timeline: text('timeline').notNull().default(''),
  createdAt: integer('created_at').notNull(),
});

/**
 * Who belongs to a space (D14). Every space has exactly one `owner`, who manages its members;
 * all members can edit its content. Deleting the user or the space deletes the membership.
 */
export const memberships = sqliteTable(
  'memberships',
  {
    spaceId: text('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'member'] }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.userId] }),
    index('memberships_user').on(table.userId),
  ],
);

/**
 * Columns of every synced row (design §3). Field names match `SyncMetadata` in
 * @lister/shared/domain, so selected rows are domain objects. Rows are never hard-deleted outside
 * the purge job: `deletedAt` marks a tombstone. Times are epoch milliseconds.
 */
const syncColumns = {
  id: text('id').primaryKey(),
  spaceId: text('space_id')
    .notNull()
    .references(() => spaces.id),
  version: integer('version').notNull(),
  deletedAt: integer('deleted_at'),
  createdBy: text('created_by').notNull(),
  updatedBy: text('updated_by').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
};

export const lists = sqliteTable(
  'lists',
  {
    ...syncColumns,
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    colour: text('colour').$type<ListColour>(),
    icon: text('icon').$type<ListIconName>(),
  },
  (table) => [index('lists_space_version').on(table.spaceId, table.version)],
);

export const items = sqliteTable(
  'items',
  {
    ...syncColumns,
    listId: text('list_id')
      .notNull()
      .references(() => lists.id),
    title: text('title').notNull(),
    quantity: text('quantity').notNull().default(''),
    note: text('note').notNull().default(''),
    position: text('position').notNull(),
  },
  (table) => [
    index('items_space_version').on(table.spaceId, table.version),
    index('items_list').on(table.listId),
  ],
);

/** "List `parent` contains list `child`" (D2), ordered among the parent's items. */
export const includes = sqliteTable(
  'includes',
  {
    ...syncColumns,
    parentListId: text('parent_list_id')
      .notNull()
      .references(() => lists.id),
    childListId: text('child_list_id')
      .notNull()
      .references(() => lists.id),
    position: text('position').notNull(),
  },
  (table) => [
    index('includes_space_version').on(table.spaceId, table.version),
    // The rules read a list's includes (loop and duplicate checks).
    index('includes_parent').on(table.parentListId),
    index('includes_child').on(table.childListId),
  ],
);

/** "Include `include` leaves out the item or list `target`" (D28). */
export const includeExceptions = sqliteTable(
  'include_exceptions',
  {
    ...syncColumns,
    includeId: text('include_id')
      .notNull()
      .references(() => includes.id),
    targetKind: text('target_kind', { enum: ['item', 'list'] }).notNull(),
    // No foreign key: it names an item or a list, and may point below the include later on.
    targetId: text('target_id').notNull(),
  },
  (table) => [
    index('include_exceptions_space_version').on(table.spaceId, table.version),
    index('include_exceptions_include').on(table.includeId),
  ],
);

/** A run: one use of a list, or an ad-hoc checklist (D1, D10). */
export const runs = sqliteTable(
  'runs',
  {
    ...syncColumns,
    title: text('title').notNull(),
    // No foreign key: the source list may be purged while the run lives on.
    sourceListId: text('source_list_id'),
    finishedAt: integer('finished_at'),
    /** A persistent run is cleared instead of finished (D30). */
    persistent: integer('persistent', { mode: 'boolean' })
      .notNull()
      .default(false),
  },
  (table) => [index('runs_space_version').on(table.spaceId, table.version)],
);

/** A run's items: copies, merged when identical (D16), with their check state. */
export const runItems = sqliteTable(
  'run_items',
  {
    ...syncColumns,
    runId: text('run_id')
      .notNull()
      .references(() => runs.id),
    title: text('title').notNull(),
    quantity: text('quantity').notNull().default(''),
    note: text('note').notNull().default(''),
    position: text('position').notNull(),
    /** JSON array of list ids; the first decides the item's section. */
    sources: text('sources', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    state: text('state', { enum: ['unchecked', 'checked', 'skipped'] })
      .notNull()
      .default('unchecked'),
    stateBy: text('state_by'),
    stateAt: integer('state_at'),
    /** An alias: this id merged into that item when it entered the run (D16). */
    mergedInto: text('merged_into'),
    /** Set with `deletedAt` when a persistent run was cleared: the clearing mutation's id (D30). */
    clearedBy: text('cleared_by'),
  },
  (table) => [
    index('run_items_space_version').on(table.spaceId, table.version),
    // Merging and the finished check read a run's items.
    index('run_items_run').on(table.runId),
  ],
);

/**
 * The answer to every mutation the server has handled, so a retried mutation id gets the same
 * answer without being applied twice.
 */
export const processedMutations = sqliteTable('processed_mutations', {
  mutationId: text('mutation_id').primaryKey(),
  spaceId: text('space_id').notNull(),
  clientId: text('client_id'),
  /** JSON: `{ "version": n }` or `{ "reason": "…" }`. */
  result: text('result').notNull(),
  createdAt: integer('created_at').notNull(),
});
