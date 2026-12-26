-- Earlier candidates stored redundant question plaintext. The utterance owns it.
-- Mark old receipts without a digest as unavailable rather than replaying a send.
UPDATE relay_records SET value = json_remove(value, '$.text'), expires_at = unixepoch('now') * 1000 + 5356800000 WHERE kind = 'gather-job';
CREATE INDEX IF NOT EXISTS relay_gather_expiry_idx ON relay_records(expires_at) WHERE kind = 'gather-job';
