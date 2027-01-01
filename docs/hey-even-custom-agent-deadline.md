# Custom Agent deadline and cancellation repair

Local P2 repair on 2027-01-02 Asia/Seoul, against the uncommitted candidate on base `31fd1d8ef1507290c37c050d8e63b708c681b862`. Existing candidate work and read-only reviewer activity were preserved; no delegation, real data, provider request, device action or publication occurred.

## Reproduced failure

Seven added synthetic regression tests failed before implementation. A never-settling `relay.status` prevented the deadline from starting and ignored request abort. After submission, a never-settling tombstone insert or removal prevented JSON 504/499, SSE closure and admission release. A rejected cleanup write replaced cancellation 499 with 500. Authentication and an unfinished body read were also outside the deadline.

The original failure output is `regressions-before.log`. Its 200 ms test guard detected the hang while the adapter's synthetic deadline was 25 ms; this is a controlled regression assertion, not a measured production latency.

## Repair and invariants

- `adapter.ts` starts the native request deadline and abort listener before authentication, body parsing and status lookup. Each asynchronous boundary races the same signal. Body cancellation is initiated without awaiting a potentially stalled source cancellation.
- Admission finalization is synchronous and idempotent. It releases only that request's admission before any storage cleanup. A late status result cannot continue an expired request, and a late finalizer cannot release a newer turn.
- Failed turns schedule question-ID-scoped cleanup without awaiting it. Tombstone insertion and utterance removal are independent, so a blocked tombstone cannot block deletion. Message deletion follows removal of that utterance. Cleanup rejections are observed and sanitized; they cannot replace the original response.
- A submission that finishes after its request has terminated schedules another cleanup for its original ID. It cannot clean another turn, an earlier completed answer or a Lens destination.
- `host.ts` supplies native `waitUntil` for background cleanup lifetime. A closed request context is handled without changing the timeout or cancellation outcome. Stream ownership keeps the deadline active until success, error or reader cancellation, then disposes its timer/listener once.

The existing exact-utterance/device response check and the host's separate `custom-agent:<device-id>` destination are unchanged. Native/public MCP, pairing, Lens device routes, existing SQL and other worktrees were not edited.

## Verification

| Evidence | Result |
| --- | --- |
| Initial failing regressions | 7/7 failed on the original implementation; log retained |
| Adapter and actual host suites | 27/27 passed after the repair |
| Full root suite | 200/200 passed |
| Types | `pnpm typecheck` passed |
| Lint | `pnpm lint` passed with the existing `lib/relay/external.ts:21` `no-useless-escape` warning |
| Diff consistency | `git diff --check` and reverse `git apply --check` of the scoped P2 patch passed; no patch was applied or reversed |

Cases cover status delay and late rejection, abort before SSE headers, stalled/rejected tombstone and removal, JSON 504/499, SSE error closure and reader cancellation, admission of the next turn, a still-active newer turn, stalled authentication/body cancellation, late submission after initial cleanup failure, and an unavailable cleanup context. The actual host regression also verifies a previous completed answer and Lens polling survive delayed cleanup while old and new replies arrive.

Only controlled stores and intercepted webhook transport boundaries were used. Expected failure-injection logs contain `custom_agent_cleanup_failed` or `custom_agent_cleanup_context_unavailable`; no exception content, credentials or conversation text is logged by these warnings.

## Final diff identity

The implementation patch contains only `lib/custom-agent/adapter.ts`, `lib/custom-agent/host.ts`, `tests/custom-agent.test.mjs` and `tests/custom-agent-host.test.mjs`; this report is a separate added file. The patch is relative to the captured pre-task candidate, because that candidate remains untracked/uncommitted rather than being represented by `HEAD`.

| File | Pre-task SHA-256 | Final SHA-256 |
| --- | --- | --- |
| `adapter.ts` | `a3164c84b574586fb759e043c619e9f4b03a339b9e1c09a054249a9f7587a687` | `4275618888f7c8cdfc250fee00773e9d06dfad34ef1c6bab4ad6aa13338efbeb` |
| `host.ts` | `70bf0c3b660395e97f664b2857573feb251aaa19216c38a54fba9a23502b72ef` | `0975295295431cd96150fbe19dace9539b717f8987810ae1b3c08050f7d90460` |
| `custom-agent.test.mjs` | `921a3b91aa202f8b13505b35d215697af8cbecc12ced6b78a509adab22b4b242` | `70d9894b967b2fe51dc5a4a2e8da432f0144d2c3c9e8d861db873ba85c80438a` |
| `custom-agent-host.test.mjs` | `01cd63d92e86b18cf502210c3b00762f711b3999f8ac07959fabc7ff11e7c1cd` | `bbd9fef2be34a19c2916cd3d4aecfaed8f2064cbae4510407033ddb546be055a` |

Evidence directory: `/Volumes/Backup/Developer/Validation/hey-even-custom-agent-2027-01-02/task_67078af74d1c/`, also retained at `/tmp/hey-even-deadline.SGkmT2/`. The scoped patch is `P2-deadline.patch`, SHA-256 `6186e7efc9bfb19e85b30ea13d8f52f521f23f426c10867cb0263c2894605ef0`; before-source snapshots, final hashes and test logs are beside it. The host pre-task snapshot is verified against its prior-task recorded hash.

## Remaining boundaries

Response termination and admission release do not depend on durable cleanup success. Store operations themselves do not accept cancellation: an unavailable store can leave an old row or permit a delayed event/reply until cleanup succeeds. Unique utterance matching and separate native destinations keep such content out of another waiting request and Lens polling; this does not cancel a Dot's already started work or undo effects on its shared context. Cleanup is best effort and subject to the host's background lifetime.

Admission remains local to an adapter/isolate, not a distributed owner lock. Different isolates and existing Lens submissions can still overlap in the same Dot session. No cross-isolate serialization, runtime D1 behavior, actual Dot response or physical Even deadline is claimed by these synthetic tests.
