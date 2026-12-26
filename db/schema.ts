import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Owner is part of every key, including subscription and message lookup keys.
export const relayRecords = sqliteTable(
  "relay_records",
  {
    owner: text("owner").notNull(),
    kind: text("kind").notNull(),
    id: text("id").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at"),
  },
  (table) => [
    primaryKey({ columns: [table.owner, table.kind, table.id] }),
    index("relay_lookup_idx").on(table.kind, table.id),
    index("relay_timeline_idx").on(table.owner, table.kind, sql`json_extract(${table.value}, '$.createdAt')`),
    index("relay_pending_idx")
      .on(table.owner, sql`json_extract(${table.value}, '$.createdAt')`)
      .where(sql`${table.kind} = 'utterance' AND json_extract(${table.value}, '$.status') != 'replied'`),
    index("relay_gather_pending_idx")
      .on(table.owner, sql`json_extract(${table.value}, '$.device')`, sql`json_extract(${table.value}, '$.next')`)
      .where(sql`${table.kind} = 'gather-job' AND json_extract(${table.value}, '$.status') = 'waiting'`),
    index("relay_gather_latest_idx")
      .on(table.owner, sql`json_extract(${table.value}, '$.device')`, sql`json_extract(${table.value}, '$.until') DESC`)
      .where(sql`${table.kind} = 'gather-job'`),
    index("relay_gather_start_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.owner} = 'gather-oauth' AND ${table.kind} = 'rate-start'`),
    index("relay_gather_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.kind} = 'gather-job'`),
    index("relay_gather_session_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.kind} = 'gather' AND ${table.id} = 'session'`),
    // Global expiry sweep over conversation rows and their text-free deletion tombstones.
    index("relay_retention_idx")
      .on(sql`json_extract(${table.value}, '$.createdAt')`)
      .where(sql`${table.kind} IN ('utterance','message','erased-utterance','erased-message')`),
  ],
);
