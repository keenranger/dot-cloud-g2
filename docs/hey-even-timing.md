# Private Hey Even duration diagnostic

`GET /api/hey-even/timing` uses the existing Sites authenticated session. It accepts no owner, device, message or time selector. The database selects at most one request belonging to that session: the most recently created retained Hey Even utterance with a stored final reply and at least 15,000 ms between the recorded server timestamps defined below. When creation timestamps tie, the query has no secondary ordering: either tied qualifying request may be selected, with no stable choice guaranteed. Lens requests, other owners, pending requests, missing finals, future records, and records at or beyond the existing 30-day retention cutoff are excluded. Completion here means that a final reply record exists, not confirmed HTTP delivery or glasses display. Cancelled requests and requests exceeding the host's default 45-second deadline whose records were deleted by cleanup are absent from this sample; this is not a timeout/cancellation history or a view of all slow requests.

The SQL projects durations inside D1. The application does not retrieve conversation text, tokens, identifiers or absolute timestamps, and adds no diagnostic records or application logs. All responses, including errors and empty results, use `Cache-Control: no-store`. The route does not enable cross-origin access. Its identity trust boundary is the same Sites-injected header used by the existing dashboard routes; never expose the Worker outside that authenticated gateway.

A matching response contains only:

```json
{
  "timing": {
    "created_to_webhook_ms": 400,
    "created_to_ack_ms": 3000,
    "created_to_final_ms": 20000,
    "webhook_to_final_ms": 19600
  }
}
```

All durations are integer milliseconds. The first three share the server timestamp assigned at Relay `submit` entry, after parsing its input and before rate-limit, retention, insertion and delivery I/O. In the Hey Even host, authentication, request-body parsing, subscription checks and admission have already run before `submit` is called; their time is excluded. `created_to_webhook_ms` measures the recorded successful webhook attempt settlement, including any time before that attempt; it is not necessarily the first attempted delivery. `created_to_ack_ms` and `created_to_final_ms` end at the server timestamps assigned while preparing the acknowledgement/final message, immediately before the respective D1 write call, not at write completion or commit. The 15,000 ms filter uses this same submit-entry-to-final-pre-write difference: a final timestamp at 14 seconds with its write completing at 20 seconds does not qualify. `webhook_to_final_ms` subtracts the recorded successful webhook settlement timestamp from the final pre-write timestamp. A same-text final retry preserves the first inserted final message timestamp; it does not replace it with the retry time. Missing, unsuccessful, invalid or out-of-order webhook/ack observations return `null` in their corresponding fields; they are never substituted with zero. A reply can race the webhook settlement and leave that observation missing. No matching completed slow request returns `{"timing":null}`; this does not mean there were no requests.

These timestamps cannot measure audio transcription, app upload, authentication/body/subscription/admission work before submit, final/ack write completion or commit delay, an individual Dot/MCP processing span, HTTP first byte/completion, device delivery, or physical glasses display. Earlier database work after submit is included in the recorded interval; the ending message write/commit delay is excluded. The webhook-to-final-pre-write interval contains Dot scheduling and processing, including MCP work, without separating those components. Do not label the stored total as the user's complete voice round trip.

## Local verification

Run `pnpm install --frozen-lockfile` and `pnpm -C even-app install --frozen-lockfile` before `pnpm test`, `pnpm lint` and `pnpm typecheck`. The companion dependency install supports the existing root runtime suite. `tests/hey-even-timing.test.mjs` runs the production SQL against the real migrations in isolated in-memory SQLite, checks the actual route, and exercises production Relay submission/acknowledgement/final/deletion writes with synthetic data and an injected transport. It also checks missing authentication/database, sanitized errors, no-store, no logs/writes, owner isolation, Lens exclusion, slow/retention boundaries, missing observations and an indexed scan through synthetic history. Actual Relay regressions also verify that a 14-second final pre-write timestamp with a 20-second write completion is excluded, a final saved before webhook settlement has null webhook durations, and a same-text final retry preserves the original final timestamp. Local SQLite results do not establish hosted D1 performance or gateway authentication behavior.

## Measurement after reviewed publication

1. Complete independent review, normal PR checks, merge and the authorized Sites release workflow. Record the published source revision and deployment identity before measuring.
2. In the existing LIVE dashboard session signed in as the requesting user, issue one same-origin GET to `/api/hey-even/timing` with normal session handling and caching disabled. Do not copy cookies, tokens or the authenticated identity header. Do not add selectors, trigger a Hey Even message, use another account or read raw D1/log rows.
3. Retain only the duration response and the deployment identity in the authorized report; avoid browser network exports or screenshots containing session/account data. Check `no-store`. A 401 means the session is unavailable, 503 means the database binding is unavailable, and `timing:null` means no qualifying retained sample. Stop and report that boundary rather than broadening the query.
4. Report the single sample's durations and nulls as observed, with the unmeasured boundaries above. One server-selected sample supplies neither a latency distribution nor proof of the specific user interaction if multiple qualifying samples exist. Do not infer a median, range, request time or HTTP status from this response.

This candidate introduces no migrations, provider calls, UI changes, feature flags or new persisted telemetry. No production measurement is performed by its tests.
