# Arrival order, pre-admission revocation and all-glasses disconnect

Local follow-up on 2027-01-02 Asia/Seoul, based on `31fd1d8ef1507290c37c050d8e63b708c681b862` plus the existing uncommitted candidate. The arrival/revocation work and the coordinator's additional all-glasses requirement are included together; earlier work and read-only reviews were preserved.

## Observed failures before repair

Seven controlled regressions failed: an older request delayed in authentication, body or status could submit after a newer valid request was pending or completed (six combinations), and revocation during status did not prevent admission. A further test showed that a delayed authentication snapshot could enter status after revocation. Separately, the all-glasses route returned success while the owner's Hey Even model lookup still returned 200 instead of 401. These failure logs are retained alongside final evidence.

## Bounded repair

The adapter assigns an isolate-local monotonic ticket at request entry. Only fully validated, reauthenticated, admitted chat requests advance a per-owner/device watermark. Completed-turn watermarks remain while an older preflight request can still arrive at admission; an older request returns 499 and emits no question even if the newer turn already completed. Invalid requests and model discovery never advance the watermark or cancel a valid wait. Earlier requests on other devices cannot cancel the active device's turn.

Revocation now marks authenticated preflight contexts as well as active waits. A temporary owner/device revocation barrier also covers requests whose authentication snapshot has not yet resolved, so a stale snapshot is rejected before entering body/status. A fresh credential lookup immediately before admission closes the storage-backed preflight gap; a changed identity is rejected. Temporary barriers and watermarks are pruned when earlier preparations finish, and expired preparation/admission entries are discarded. The existing total request deadline, request-local cancellation timers and identity-checked release remain in place.

All-glasses disconnect removes the owner's Lens devices, Hey Even credentials and pairing key in one existing D1 batch. Only after successful storage revocation does the route notify the adapter for all that owner's active/preparing requests. Individual Lens and Hey Even revocation keep their original separate scopes. Cancellation releases the old admission immediately so a new explicit credential can recover without waiting for the old request's timer.

The dashboard passes its existing global-disconnect busy state into the Hey Even card. The card hides its one-time plaintext, invalidates in-flight UI operations, disables credential actions and refreshes metadata as the operation settles. No old credential is restored after all-disconnect; new explicit issuance is still available. Existing conversation records and another owner's credentials are not erased by the disconnect operation.

## Verification

| Check | Observed result |
| --- | --- |
| Test-first arrival/preflight failures | Seven failed before the repair |
| Test-first late-auth barrier | Failed before the added barrier |
| Test-first all-glasses disconnect | Model lookup was 200 after disconnect; expected 401 |
| Delayed auth/body/status ordering | Older A rejected with 499; newer valid B remains pending or completes; no older event is emitted |
| Malformed later question | Does not cancel or obsolete the valid earlier request |
| Revocation snapshots | Individual and all-disconnect reject requests delayed on either credential lookup, before any event |
| Root suite | 215/215 passed |
| Types/lint | Passed; lint retains the existing `lib/relay/external.ts:21` warning |
| Local workerd | Authenticated socket-level partial-body A cannot resurrect after B completes; malformed B does not obsolete A; individual revoke during A's body wait emits no event |
| All-disconnect workerd/UI | Active and authenticated-body-waiting requests terminate, Lens and Hey Even lookup fail, other-account lookup succeeds, UI hides/refreshes, reissue and new chat recover |
| Existing workerd/UI regression | Create/copy/hide/remount/individual revoke and JSON/SSE disconnected-client replacement still pass |

The worker helper records only synthetic arrival/authentication markers, wraps the real credential lookup and uses real local D1. Webhooks remain intercepted. The UI is the actual component under React Test Renderer with synthetic clipboard/focus hosts; the dashboard's disabled-prop wiring is source-checked, not a browser-rendered dashboard audit. React Test Renderer deprecation and an expected broken pipe from a deliberately disconnected client are retained in the runtime log.

Reproduction: `pnpm test`, `pnpm typecheck`, `pnpm lint`, and `node tests/hey-even-workerd.mjs /tmp/hey-even-ui-deps/node_modules/react-test-renderer/package.json`. The renderer package is task-local; no application dependency or global configuration changed.

## Review artifacts

Evidence directory: `/Volumes/Backup/Developer/Validation/hey-even-custom-agent-2027-01-02/task_d574515c6357/`. `incremental.patch` is relative to the preceding setup candidate (its recorded cumulative SHA was `fdb59f1f0f720161133f1fe9c608711f9e9f3b295d8610a109a3acad8f50a4e6`). `cumulative.patch` includes the complete local candidate against the base commit. `source.sha256` records final file identities; final patch and manifest hashes are in the handoff. Both patches were checked in reverse without modifying the source.

Changed responsibilities: adapter ordering/preflight cancellation, host cancellation signature, atomic all-device SQL and route notification, the Hey Even card/dashboard busy-state connection, and synthetic Node/workerd tests. No production setting, account, real credential, device, real message, publication, push, PR, deployment or additional agent was used.

## Remaining boundaries

Arrival tickets, temporary revocation notifications and admission coordination are per adapter/isolate. Other isolates can still overlap questions. Durable credential deletion blocks fresh authentication there, but an already admitted request on another isolate does not receive this local cancellation notification and can continue until its existing deadline. This is not distributed stream revocation or proof of hosted D1 consistency.

Storage writes and already delivered Dot work remain non-cancellable. Cleanup is best effort under storage failure, while exact utterance/device correlation and native reply destinations preserve response/Lens separation. The owner still shares one existing Dot context; proactive `send_message_to_g2` remains a Lens delivery path. Actual Dot response, hosted behavior, browser accessibility and physical Even performance remain unverified.
