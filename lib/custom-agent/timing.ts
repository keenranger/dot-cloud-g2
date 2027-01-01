export type HeyEvenTiming = {
  created_to_webhook_ms: number | null;
  created_to_ack_ms: number | null;
  created_to_final_ms: number;
  webhook_to_final_ms: number | null;
};

// Project durations inside D1: conversation values, identities and absolute times never leave the database.
// The owner/timeline index bounds the reverse scan to this owner's retained utterances; reply joins use the PK.
export const heyEvenTimingQuery = `
WITH timings AS (
  SELECT
    CASE WHEN json_extract(u.value, '$.lastDelivery.category') = 'accepted' THEN
      CAST(ROUND((julianday(json_extract(u.value, '$.lastDelivery.at')) - julianday(json_extract(u.value, '$.createdAt'))) * 86400000) AS INTEGER)
    END AS accepted_ms,
    CAST(ROUND((julianday(json_extract(a.value, '$.createdAt')) - julianday(json_extract(u.value, '$.createdAt'))) * 86400000) AS INTEGER) AS ack_ms,
    CAST(ROUND((julianday(json_extract(f.value, '$.createdAt')) - julianday(json_extract(u.value, '$.createdAt'))) * 86400000) AS INTEGER) AS final_ms,
    json_extract(u.value, '$.createdAt') AS created_at
  FROM relay_records u INDEXED BY relay_timeline_idx
  JOIN relay_records f ON f.owner = u.owner AND f.kind = 'message' AND f.id = 'reply_' || u.id
    AND json_extract(f.value, '$.stage') = 'final'
    AND json_extract(f.value, '$.deviceId') = json_extract(u.value, '$.deviceId')
  LEFT JOIN relay_records a ON a.owner = u.owner AND a.kind = 'message' AND a.id = 'ack_' || u.id
    AND json_extract(a.value, '$.stage') = 'ack'
    AND json_extract(a.value, '$.deviceId') = json_extract(u.value, '$.deviceId')
  WHERE u.owner = ? AND u.kind = 'utterance'
    AND json_extract(u.value, '$.deviceId') GLOB 'custom-agent:*'
    AND json_extract(u.value, '$.status') = 'replied'
    AND json_extract(u.value, '$.createdAt') > ?
    AND json_extract(u.value, '$.createdAt') <= ?
    AND json_extract(f.value, '$.createdAt') <= ?
)
SELECT
  CASE WHEN accepted_ms BETWEEN 0 AND final_ms THEN accepted_ms END AS created_to_webhook_ms,
  CASE WHEN ack_ms BETWEEN 0 AND final_ms THEN ack_ms END AS created_to_ack_ms,
  final_ms AS created_to_final_ms,
  CASE WHEN accepted_ms BETWEEN 0 AND final_ms THEN final_ms - accepted_ms END AS webhook_to_final_ms
FROM timings WHERE final_ms >= 15000 ORDER BY created_at DESC LIMIT 1`;

export function recentHeyEvenTiming(db: D1Database, owner: string, now = Date.now()) {
  const at = new Date(now).toISOString();
  const cutoff = new Date(now - 30 * 86_400_000).toISOString();
  return db.prepare(heyEvenTimingQuery).bind(owner, cutoff, at, at).first<HeyEvenTiming>();
}
