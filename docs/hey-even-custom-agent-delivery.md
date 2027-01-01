# Final-delivery credential validation across local instances

Local follow-up on 2027-01-02 Asia/Seoul against base `31fd1d8ef1507290c37c050d8e63b708c681b862` and the prior uncommitted ordering candidate. This addresses the two shared-D1 observations in `/tmp/hey-even-review3.Vwm9MI/report.md`; no production account, message, device, provider call, publication or delegation was used.

## Result and minimal changes

The adapter revalidates the **original request's bearer credential** immediately before accepting stored final text. The resolved owner and exact device must still match the request's original identity. The check uses the existing request deadline and cancellation signal. Failure leaves completion false, returns a JSON error or an SSE error without answer content/stop/DONE, and schedules the existing ID-only cleanup. A stalled lookup cannot extend the deadline.

For a live 409 conflict with a different device, the host can now query whether the **previous wait's exact owner/native credential ID** still exists. It never treats an unavailable lookup as revocation. A valid old credential keeps 409. Only a confirmed missing old credential can release that old wait, after the incoming credential is revalidated and the previous lease and arrival watermark are checked again. A concurrent change of lease remains conservatively 409. No plaintext old token is stored in admission state.

`lib/custom-agent/credentials.ts` adds an owner/kind/device-ID validity read; `host.ts` supplies it to the adapter. The generic adapter keeps 409 when this host capability is absent. Existing normal same-device replacement, owner isolation, Lens destinations, MCP tools and individual/all revocation writes remain unchanged.

## Synthetic evidence

The new `tests/hey-even-shared-workerd.mjs` runs two separate workerd workers with one ephemeral D1 database and intercepted outbound webhooks. A receives questions; B performs individual/all revocation and MCP reply writes. It uses synthetic identities and credentials only. Its optional snapshot-directory argument bundles the exact pre-task adapter/host/credential modules for a before comparison without replacing working source.

| Check | Observed result |
| --- | --- |
| Pre-task shared-D1 comparison | Four JSON/SSE × individual/all cases leaked the final synthetic answer; four recovery cases returned 409 |
| Final shared-D1 comparison | All four delivery cases withhold final text after B revokes; JSON returns 401 and SSE reports code 401 without successful completion |
| Normal response and recovery | Fresh credentials recover on A after B revokes the old wait, and their correlated normal answers complete |
| Valid other device | Still receives 409; a valid old wait is not displaced |
| Other account/Lens | Other-account models remain 200 on both workers; individual native revoke preserves Lens, and all-glasses revoke invalidates that owner's Lens credential |
| Final-validation failure | JSON/SSE reject/hang/changed-identity tests withhold text, sanitize errors and retain the original deadline |
| Unknown old-credential validity | A simulated lookup failure does not evict a valid wait, which still returns its normal answer |
| Root suite | 222/222 passed |
| Types/lint | Passed; lint has the existing `lib/relay/external.ts:21` escape warning |
| Existing workerd/UI suite | Passed ordering, invalid-request isolation, individual/all revocation, reissue and JSON/SSE reconnect scenarios |

Reproduce with `node tests/hey-even-shared-workerd.mjs`; pass `/tmp/hey-even-delivery-before` to compare the captured pre-task source. Existing UI regression uses `node tests/hey-even-workerd.mjs /tmp/hey-even-ui-deps/node_modules/react-test-renderer/package.json`. React Test Renderer deprecation and the expected disconnected-socket broken-pipe log remain labelled in that separate regression log.

## Cost and remaining boundaries

A normal final answer adds **one credential lookup** and its hash computation. A conflict with a still-valid old device adds one owner/ID lookup before returning 409. A potentially recoverable revoked conflict adds that lookup plus one incoming-credential revalidation. These are reads only, not new model/provider calls, polling loops or schema changes. Their elapsed time consumes the existing request deadline; a near-deadline answer can therefore be withheld rather than delivered without verification. No production latency or user benefit was measured.

The guarantee is conditional on the final lookup seeing the committed revocation. A revoke racing after that read, bytes already transmitted/buffered, hosted D1 consistency and network delivery are not made atomic with database revocation by this change. Local shared-D1 tests do not establish those hosted properties.

Remote revocation still does not proactively wake a request on another isolate when there is no final reply. It may wait until a reply, local recovery attempt or the existing deadline. Arrival ordering and local cancellation remain isolate-local; simultaneous valid requests on different isolates can both execute. Already-started Dot work and shared Dot context are unchanged. Exact utterance/device correlation continues to keep native answers separate from Lens; proactive `send_message_to_g2` remains a Lens route.

## Diff and artifacts

Evidence is `/Volumes/Backup/Developer/Validation/hey-even-custom-agent-2027-01-02/task_bc03ffe93b9a/`. `incremental.patch` compares against the previous ordering candidate, whose cumulative hash was `3ec695a6400cfe8fb565eb75ec21768a54b42abf5253b77e61d5bc513af8fd76`; `cumulative.patch` includes the entire local candidate against the base commit. `source.sha256` identifies the final files, and both patches were reverse-checked without applying them. Final artifact hashes are in the handoff.

All previous source and review evidence remains intact. Changes are local and uncommitted; actual Dot, browser accessibility, hosted behavior and physical Even response remain unverified.
