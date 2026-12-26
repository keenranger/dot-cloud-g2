-- Drizzle's SQLite SQL emitter quotes SQL index expressions as split identifiers.
-- Keep the generated snapshot and express these indexes with native SQLite syntax.
CREATE INDEX relay_gather_pending_idx ON relay_records(owner, json_extract(value, '$.device'), json_extract(value, '$.next')) WHERE kind = 'gather-job' AND json_extract(value, '$.status') = 'waiting';
--> statement-breakpoint
CREATE INDEX relay_gather_latest_idx ON relay_records(owner, json_extract(value, '$.device'), json_extract(value, '$.until') DESC) WHERE kind = 'gather-job';
--> statement-breakpoint
CREATE INDEX relay_gather_start_expiry_idx ON relay_records(expires_at) WHERE owner = 'gather-oauth' AND kind = 'rate-start';

--> statement-breakpoint
-- Discard unkeyed source fingerprints from the earlier candidate.
DELETE FROM relay_records WHERE owner = 'gather-oauth' AND kind = 'rate-start';
