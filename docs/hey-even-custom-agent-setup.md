# Hey Even owner setup and reconnect: local candidate

Current local candidate on 2027-01-02 Asia/Seoul, based on `31fd1d8ef1507290c37c050d8e63b708c681b862`. This supersedes the earlier reports' statements about reusing Lens device credentials or rejecting every overlapping same-device question. All changes remain uncommitted and undeployed.

## Owner workflow

The existing authenticated dashboard now includes a Hey Even section. An explicit create action issues a dedicated credential, shows it once and offers copy/hide controls. A signed-in owner can list connection metadata and revoke individual credentials. Refresh, hide, page hide and unmount discard the displayed plaintext; no storage or recovery endpoint retains it. The UI checks that a newly issued ID is still in the currently authenticated owner's list before displaying it.

The card supplies a separate chat URL derived from the current origin and links the [official setup guide](https://support.evenrealities.com/hc/en-us/articles/18505639031055-Custom-Agent-Setup-Guide). Configure Custom agent in Even AI settings, enter that URL and the dedicated credential in separate fields, then activate the connection. The guide's current-message OpenAI-style request, fixed model/header and model discovery contract are supported. Unknown top-level options such as `temperature`, `max_tokens`, `user` and `stream_options` are ignored, never used for owner/session routing. Empty messages, non-user roles, non-string content and invalid stream values remain invalid. No device request was captured, so undocumented request shapes remain unverified.

The new card is Korean for Korean locale and explicitly English for other locales. It uses labelled native fields/buttons and a polite status region. Browser layout, actual focus movement, assistive-technology announcements and optical readability are not claimed by the synthetic React test.

## Credential boundary

- `app/api/hey-even/route.ts` requires existing trusted owner authentication; mutations additionally require the same Origin. GET returns only IDs, timestamps and the token-free chat URL. POST is the only plaintext response. Responses are `no-store`.
- `lib/custom-agent/credentials.ts` keeps only a SHA-256 lookup hash and metadata under the separate `hey-even-device` record kind. Credentials have an `he_` prefix, are random, and authorize only model discovery and native chat. Issuance is owner-rate-limited; the UI lists revocable credentials without revealing them again.
- The host accepts only this dedicated kind. Lens tokens, connection keys, delegated MCP tokens and owner identity headers cannot substitute for a Hey Even credential. Conversely, Hey Even credentials are rejected by Lens device APIs and both MCP authentication paths. No administrator permission is shared.
- Revoke is owner-scoped and cannot delete another owner's credential or a Lens row. It invalidates future authentication and marks an in-flight native wait for cancellation in this isolate. No credential is placed in a URL, logged or bundled in the application. Explicit clipboard copy is the only clipboard write.

This uses existing generic relay storage and indexes; it changes no schema, provider setting, production account or environment configuration.

## Safe replacement without a disconnect signal

A fully authenticated, parsed, valid question with an active Dot subscription can replace an older wait from the same credential/device. Another device receives 409 while a live owner wait exists. Invalid credentials, malformed questions and model discovery do not replace a wait.

The active record contains plain device/expiry/cancellation data, not another request's I/O objects. An attempt to call the previous request's AbortController directly passed Node tests but failed in workerd with a cross-request I/O exception. The final implementation marks cancellation data; each request's own 50 ms timer performs its cancellation in its original workerd context. A final answer also checks the cancellation mark before returning. Expired admission records are pruned, and identity-checked finalization prevents an old request from releasing a newer wait.

Each question still has a unique utterance ID and a `custom-agent:<device-id>` reply destination. Cleanup targets only that ID. Earlier answers, another owner/device and Lens polling remain separate. Cleanup and already-running Dot work remain best effort: replacing a wait cannot undo effects in the shared Dot context.

The UI explicitly explains that Lens and Hey Even share the existing owner's Dot context. Dot must use `reply_to_g2` for correlated replies. `send_message_to_g2` remains a proactive Lens tool and can display in Lens; its behavior was not changed or presented as delivery to Hey Even.

## Verification

| Check | Observed result |
| --- | --- |
| Test-first replacement regression | Failed before the repair; `replacement-before.log` retained |
| Root automated suite | 202/202 passed |
| Types and lint | Types passed; lint passed with the pre-existing `lib/relay/external.ts:21` escape warning |
| Owner credential route | Missing identity/foreign Origin rejected; one-time plaintext, hashed storage, cross-owner revoke isolation and revocation of a pending wait passed |
| Credential privilege boundaries | Lens and MCP cross-use rejected; Lens token cannot enter native chat |
| Same/different-device and invalid-request handling | Valid same-device replacement passed; other device 409 and malformed request 400 preserve the existing wait |
| React UI through workerd | Real component mounted with synthetic clipboard/focus hosts; create, copy, hide, remount without reveal, revoke and resulting model 401 passed |
| Socket-level reconnect | Real local workerd/D1 and intercepted webhook: disconnected JSON and SSE clients remained accepted after 200 ms; malformed request did not cancel them; valid same-device request replaced them, old ID reply was rejected and new final text completed |
| Workerd active revocation | UI revoke terminated a still-open native request with 499 |

The workerd harness uses a newly migrated ephemeral D1 and synthetic owner identity/credentials only. All outbound webhook calls are intercepted and asserted against the known callback host. There is no connection to a real Dot, account, provider inference service or physical device.

The UI test uses React Test Renderer 19.2.6 in a task-local package, not a new application dependency. Its deprecation warning is retained. An expected broken-pipe workerd log occurs when the intentionally disconnected client cannot receive its terminal response. Initial module-resolution and cross-request-I/O failures were preserved and repaired; no failure was treated as successful runtime proof.

Reproduce the full integration with `node tests/hey-even-workerd.mjs /tmp/hey-even-ui-deps/node_modules/react-test-renderer/package.json` after preparing that separate package. `tests/helpers/hey-even-worker.ts` is a test-only worker entry, not an application route or deploy target. The UI's focus hosts are mocks; this is not a rendered browser/accessibility-tree audit.

## Files and review evidence

This stage adds `app/components/hey-even.tsx`, the owner management route, dedicated credential service and a workerd/UI harness, mounts the new card in the existing dashboard, and updates adapter/host tests for the dedicated credential contract and replacement behavior. Existing Lens, public/native MCP, pairing, SQL, provider settings and other worktrees remain unchanged.

Evidence is under `/Volumes/Backup/Developer/Validation/hey-even-custom-agent-2027-01-02/task_20d943150599/`. `cumulative.patch` contains all candidate changes relative to the base, including earlier local work; `source.sha256` lists the exact final files. The cumulative patch was checked in reverse without applying it. The handoff carries its final SHA-256 to avoid a self-referential report hash.

Remaining boundaries are shared Dot memory, isolate-local admission/revocation notification, hosted identity/transport/resource behavior and actual Dot response reliability/latency. Real user benefit and Even device behavior remain unmeasured. No real credential, account, message, device, external publication, push, PR, deployment or additional agent was used.
