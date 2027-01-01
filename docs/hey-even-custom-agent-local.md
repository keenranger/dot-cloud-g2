# Hey Even to an existing ChatGPT Dot: local candidate

Historical first-stage report: the unmounted candidate below was subsequently integrated with the existing product authentication and event path in [the host-integration report](hey-even-custom-agent-host.md). Its original evidence and limitations are preserved here.

Observed on 2027-01-01 against source `31fd1d8ef1507290c37c050d8e63b708c681b862`, branch `keenranger/feat-hey-even-chatgpt`, with the three additions listed below uncommitted. This is an implementation and synthetic integration result, not a connected Dot or glasses result.

## Finding and existing setup path

The requested outcome is to speak through the built-in **Hey Even** entry point to the user's existing ChatGPT Dot. Opening Lens or selecting another model would not satisfy it.

The official [Even AI guide](https://support.evenrealities.com/hc/en-us/articles/14274515708559-Even-AI) confirms that selecting an agent changes where Hey Even sends questions. Its documented built-in account connections name Muse, Grok Bot and Hark Pro; it does not document connecting an existing ChatGPT Dot account. The reserved Custom Agent name `Dot` does not establish a working native Dot integration. No account or device was inspected.

The [Custom Agent guide](https://support.evenrealities.com/hc/en-us/articles/18505639031055-Custom-Agent-Setup-Guide) supplies the applicable setup path: Even AI settings, Agent configuration, then Custom agent. Supply the full chat-completions address and a connection credential, save it, and select it as active. Its contract requires authenticated model discovery and a nonempty JSON chat reply. The app supplies only the present user message and fixed OpenClaw routing values; connection identity must determine session continuity. Streaming is not a documented requirement. A phone-reachable host is required. No ready address or credential was created here.

Existing repository source does not expose `/v1/models` or `/v1/chat/completions`. This was checked in the working tree, `git log --all -S '/v1/chat/completions' --source --remotes`, and `git grep` across the first 200 remote revisions. Current Lens onboarding remains usable for its separate companion-app flow, not the requested native entry point.

## What the current Dot connection can do

The relay exposes tools for a Dot to call. `Relay.submit` stores a question and notifies an already subscribed ChatGPT conversation; `reply_to_g2` later stores the authenticated caller's final text. MCP is not itself an inference service.

The current [OpenAI MCP Events documentation](https://developers.openai.com/plugins/build/mcp-events) describes subscribed conversations receiving webhooks and following the user's instructions. Thus a direct prompt API is not necessary for a conditional event-to-reply bridge. A subscription, successful callback, and actual model tool reply are distinct steps. No reviewed public documentation established a direct API for prompting the user's existing Dot session.

Source anchors are `lib/relay/core.ts` (`submit`, `subscription`, `deliver`, `reply`), `lib/relay/mcp.ts` (`dispatch` and event definition), and the existing device routes. Existing subscriptions use owner-scoped storage and the filter `session_id: g2`.

```text
Even Custom Agent request
  -> authenticate connection
  -> isolated relay namespace / new utterance ID
  -> existing Relay.submit / subscribed MCP webhook
  -> existing Dot, if connected and instructed to answer
  -> authenticated reply_to_g2 / durable final reply
  -> exact-utterance wait / JSON or final-text SSE
```

The relay can authenticate the MCP caller and correlate its text. It cannot attest that a particular model or Dot produced that text. No synthetic answer is used outside tests, and there is no echo, fallback model, CLI agent or invented Dot API.

## File strategy and implementation

Only these files were added:

| File | Responsibility |
| --- | --- |
| `lib/custom-agent/adapter.ts` | Request handler for authenticated models, chat and connection-scoped MCP; reuses `Relay`, `Store` and MCP dispatch |
| `tests/custom-agent.test.mjs` | Controlled synthetic event/tool round trip using production relay logic and D1 SQL against in-memory SQLite |
| `docs/hey-even-custom-agent-local.md` | Findings, evidence, design advice and remaining boundaries |

There is no production route registration, listener, dashboard change, migration, manifest change or new dependency. A host must supply a relay/store pair referring to the same storage and a real authenticator. The library does not issue credentials or read credentials, environment files, account sessions or application auth stores. The tests supply disposable, fixed fixture credentials.

The host authenticator resolves separate `even` and `dot` audiences to stable `{owner, deviceId, connectionId}` values. Caller-controlled model/header/session fields cannot select an owner. Existing companion tokens are not accepted by the fixture authenticator; any future host must preserve that separation, revocation and secure credential storage.

Each tuple maps to a distinct relay owner namespace. Existing owner records and their `g2` subscriptions remain untouched. The unchanged event filter still says `g2` inside each namespace: it is not advertised as a new Dot session-creation API. The same tuple reuses its stored subscription, while separate tuples cannot read or answer each other's questions. This establishes **relay routing and storage isolation**, not **Dot memory isolation**. Using the same existing Dot for multiple authenticated connections could share its learned context. Separate host conversation bindings would need evidence before promising independent Dot contexts.

One turn per connection is admitted per adapter process, with a maximum of 32 active turns. A second turn receives 409. The default final-reply deadline is 45 seconds, an implementation choice rather than a verified Even timeout. Delivery failure yields 502, absent subscription 503, deadline 504 and request cancellation 499. Cancellation fences and removes only the corresponding local question and its answer records. A tombstone also prevents a delayed submission from inserting after cancellation. It does not cancel work already delivered to Dot.

Normal chat returns only the nonempty final reply stored for the exact generated utterance and device. Acknowledgements cannot become final content. With `stream: true`, the response opens an SSE envelope containing the assistant role, then one complete final-text delta, a stop frame and DONE. This is **final-text SSE transport**, not incremental model output. Failure after headers is an explicit SSE error with no successful completion marker. It does not extend the app's unmeasured deadline.

The scoped MCP catalogue omits proactive sending and global retention maintenance. Existing production MCP handlers and tools are unchanged.

## Verification and evidence

Evidence directory: `/Volumes/Backup/Developer/Validation/hey-even-custom-agent-2027-01-01/task_c50e677b8a78/` (also retained at `/tmp/hey-even-custom-agent.rtY6Ob/`). The final source checks covered all implementation changes; this report was then finalized.

| Requirement | Method and exact scope | Observed result | Artifact |
| --- | --- | --- | --- |
| Model and JSON/SSE contracts | New Request/Response handler, controlled event transport, actual MCP dispatch and `D1Store`, migrated in-memory SQLite | 13/13 tests passed; all reply text originated at the synthetic MCP tool boundary | `adapter-tests.log` |
| Authentication and connection isolation | Both route audiences, same-owner different-device reverse-order answers, cross-connection reply rejection | Passed; model discovery emits no question | `adapter-tests.log` |
| Failure and ordering | Immediate reply, acknowledgement/final, duplicate/conflicting/empty replies, callback failure, overlap, timeout, cancellation, delayed insertion and late reply | Passed; no late text delivered to another turn | `adapter-tests.log` |
| Existing integrated source | `pnpm test` after final code changes, including existing companion entry-point harness and same-store companion coexistence | 186/186 passed | `root-tests-final.log` |
| Types | `pnpm typecheck` | Passed | `typecheck.log` |
| Lint | `pnpm lint` and targeted lint | Passed with one pre-existing `no-useless-escape` warning at `lib/relay/external.ts:21` | `lint.log` |
| Formatting | `pnpm exec oxfmt` on the two added code files | Passed | Tool output |

The first full test run failed because `even-app/node_modules/typescript` was missing; this failure is preserved in `root-tests.log`. A frozen companion install reused 21 cached packages, downloaded none, and changed no manifest or lockfile (`companion-install.log`). A rerun passed 182 tests before four additional regression cases were added; the final run passed 186. The SQLite fixture serializes batch transactions on its single connection; it does not establish hosted D1 scheduling or quotas.

These are synthetic Request/Response and database tests, not a socket-level HTTP client, rendered Even App, signed public-webhook delivery or actual Dot inference. Existing signing tests passed in the root suite; the new harness injects the event transport. No browser, simulator or physical-device operation was necessary for this unmounted backend-only candidate.

## Oracles review

The same de-identified Korean design question was sent in parallel from an empty temporary directory to all three required models, with file/tool access and delegation forbidden in the question. All completed with exit 0. Raw question and answers are `question.txt`, `neon.txt`, `fable.txt` and `astra.txt` in the evidence directory.

| Oracle | Recommendation and strongest objection | Integration |
| --- | --- | --- |
| Gemini Neon `gemini-4-neon-high` | Conditional JSON bridge, separate credentials, one in-flight turn, fail closed; proposes rejecting SSE. Autonomous Dot delay and shared context may defeat the experience. | Adopted authentication, correlation, timeout/cancellation fences and failure cases. Kept requested SSE, explicitly limited to final-text transport. |
| Claude Fable `claude-fable-5-2` | Reuse the relay's durable reply rather than inventing a direct Dot API; recommends delayed SSE headers and one owner connection with existing storage. The caller's identity does not prove a specific Dot authored text. | Adopted exact-text/provenance boundary and production preservation. Used separate namespaces instead of sharing the existing owner's subscription. Early SSE is documented with explicit post-header errors. |
| Codex Astra `gpt-6.3-astra` | Conditional event-to-wait bridge, separate stable connections, one pending turn and cancellation-safe matching. Existing `g2` routing does not prove independent Dot conversations or acceptable latency. | Adopted separate namespaces, guarded admission, late-reply tests and the distinction between local isolation and Dot context. |

The three agree on conditional feasibility and the unproven runtime boundary. They disagree about SSE and whether cancelled work should remain pending for the model. This candidate implements explicit SSE transport and removes cancelled local work to prevent stale pending requests, without changing production behavior. Agreement was not treated as proof: source confirms internal submission reuse, device-correlated reply storage and owner checks; official documentation confirms the event subscription direction.

## Remaining work and product effect

The expected benefit is using the existing Dot from Hey Even without switching to Lens. No end-user benefit, latency improvement or actual Dot reply was measured in this task.

Before a real connection can work, a separately authorized host integration must provide the genuine authenticator, a phone-reachable private endpoint and an authenticated MCP connection in which the **existing intended Dot** subscribes to this new namespace. Existing Lens subscriptions are not silently copied. A restart currently loses active HTTP waits; old accepted questions may remain pending until retention or explicit cleanup. Distributed admission, restart recovery and network-host hardening are outside this local prototype.

The smallest later authorized experiment is one harmless native Even question through the connected existing Dot, followed by one reference-to-the-previous-question check. Record save-time model discovery, actual final tool caller, end-to-end delay, Even's real deadline and retention of context. If multiple devices are required, add a cross-connection context-leak check. A successful local fixture cannot replace this evidence.

All existing `firefish` changes were left untouched. No real-account access, token issuance, real-message access, device action, external publication, push, pull request or deployment was performed. Source remains local and uncommitted for coordinator review.
