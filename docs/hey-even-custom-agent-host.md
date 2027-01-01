# Existing Dot host integration: local source verification

Follow-up on 2027-01-02 Asia/Seoul. Base source is `31fd1d8ef1507290c37c050d8e63b708c681b862` on `keenranger/feat-hey-even-chatgpt`, plus the uncommitted local candidate and this integration. The goal remains a reply from the user's existing ChatGPT Dot through native Hey Even.

## Result

The product has a supported authentication and event path that can be wired to the adapter. It does not require inventing a Dot inference API or substituting another model. Local route-source tests now exercise the real device-token validator, production signed webhook sender, and both existing authenticated MCP reply routes.

No actual Dot was contacted. No new code was deployed, no real credential was read or issued, and no real message was accessed or sent. This result proves the local host integration with controlled boundary responses, not the complete user outcome.

## What the product supports

| Boundary | Existing implementation | Host integration |
| --- | --- | --- |
| Even connection identity | `Relay.authenticate` validates a paired device's stored token hash and resolves its owner/device ID | Reused for both new `/v1` routes; no cookie or caller-supplied owner-header fallback |
| Native Dot MCP | `app/mcp/route.ts` uses Sites-injected owner identity | Unchanged; the Dot still subscribes and replies here |
| Public OAuth Dot MCP | `app/api/external-mcp/route.ts` validates a delegated grant through `ExternalConnections.authenticate` | Unchanged; revoked grants continue to invalidate their subscriptions |
| Question event | `runtime()` constructs `Relay` with its default `webhookTransport`, including callback validation and signed headers | Reused without a replacement transport or copied callback credential |
| Durable final answer | Existing owner-scoped `reply_to_g2` writes the final reply for its exact utterance | The waiting native request reads only that generated utterance and destination |

The first candidate used separate owner namespaces, which could not see an existing owner's subscription. The host adapter now reuses the existing authenticated owner's `g2` session. This is necessary to reach the existing Dot through its currently supported MCP connection. It deliberately does not claim separate Dot memory for each phone or saved Even connection.

Native answers use a derived reply destination `custom-agent:<authenticated-device-id>` while Lens retains its existing UUID device destination. This separates answer delivery even if the same paired credential is used for both entry points; existing `/api/device/messages` polling does not receive native answers. The credential still resolves to the original owner and is revoked through the original device record. There is no new issuer, new token type, or client-selected destination.

## Files and strategy

| File | Change |
| --- | --- |
| `app/v1/models/route.ts` | Adds authenticated model discovery and preflight using the product host |
| `app/v1/chat/completions/route.ts` | Adds JSON/final-text-SSE chat and preflight using the same host |
| `lib/custom-agent/host.ts` | Reuses real `runtime()`, `D1Store` and device authentication; a small subclass overrides only owner scope |
| `lib/custom-agent/adapter.ts` | Adds the protected scope extension point; default isolated behavior remains available to the original tests |
| `tests/custom-agent-host.test.mjs` | Exercises actual route modules, production SQL/authentication and real signed sender with synthetic stored credentials and an intercepted fetch boundary |
| `docs/hey-even-custom-agent-local.md` | Marks the first-stage report historical and points here |

Existing native/public MCP, device, owner management, pairing and OAuth route implementations are unchanged. No manifests, lockfiles, schema, environment settings, feature flags or deployment configuration were changed. The existing `firefish` worktree was not edited.

The host caches admission per D1 binding within one isolate. Since it intentionally uses one existing Dot session, it admits one native question per owner at a time. Existing Lens submissions remain independently supported and may reach that same Dot context. Admission is not a cross-isolate distributed lock.

The 45-second reply deadline remains an implementation choice, not a measured Even App deadline. Host polling is every two seconds to reduce repeated reads; this can add up to approximately two seconds to observation of an already stored final answer. No end-to-end latency or user benefit was measured. Current [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) were checked; hosted Sites resource limits and real D1 scheduling were not inferred from local SQLite.

## Synthetic verification

Test credentials are fixed, synthetic strings inserted as hashed fixture rows in migrated in-memory SQLite. The host tests never invoke pairing, grant exchange or any token-issuance route. Native MCP identity headers exist only inside the local route-module harness at the same trusted boundary as the existing HTTP tests. No synthetic identity header was sent to a hosted Site.

The only outbound operation is intercepted `fetch` from the **real** `webhookTransport`. The harness validates its destination, redirect handling and Standard Webhooks signature, then supplies controlled callback responses. Its synthetic Dot consumer invokes the **existing** MCP route and `reply_to_g2`; it does not write reply rows directly or echo the question.

| Check | Observed result |
| --- | --- |
| Actual new route modules and existing device auth | Model discovery succeeds for a seeded paired device; absent, wrong, delegated-MCP and revoked device credentials fail; no new device is issued |
| Existing native Dot subscription and production signed sender | Synthetic question reaches the expected owner callback and the existing native MCP reply completes JSON chat; the original subscription row is unchanged |
| Existing delegated OAuth MCP route | A seeded valid delegated grant subscribes/replies through `/api/external-mcp`; spoofed owner headers do not change ownership; final-text SSE completes |
| Owner and device separation | Two owners receive only their own reverse-order answers; wrong-owner reply is rejected; a second native turn for the same owner receives 409 |
| Lens coexistence | Existing Lens submission/poll succeeds, while native answers remain absent from Lens polling even with a reused device credential |
| Missing/revoked upstream connection | Returns 503 without assistant content; device credentials cannot call either authenticated Dot MCP route |
| Full regression suite | 191/191 passed |
| Type checking | `pnpm typecheck` passed |
| Lint | `pnpm lint` passed with one pre-existing `no-useless-escape` warning at `lib/relay/external.ts:21` |

The five new host tests passed, alongside the original thirteen adapter tests and the existing suite. The first test-first run failed because the new route modules did not yet exist; the subsequent route implementation resolved that failure. The source-level harness does not establish socket-level router dispatch, hosted identity-header stripping, D1 guarantees, actual Dot behavior or phone reachability. No framework build or UI/device validation is claimed.

Evidence is preserved under `/Volumes/Backup/Developer/Validation/hey-even-custom-agent-2027-01-02/task_f32be560ba71/`; the working logs are `/tmp/hey-even-host-integration.HE87ZU/`. The previous three-model question and full answers remain in the first report's evidence directory.

## Existing three-Oracles advice and integration

No additional delegation or model calls occurred in this follow-up.

| Oracle | Recommendation | Strongest objection | Why adopted or constrained here |
| --- | --- | --- | --- |
| Gemini Neon `gemini-4-neon-high` | Fail-closed JSON bridge, separate authentication audiences, one active turn and timeout/cancellation fences; prefers rejecting SSE | Autonomous Dot latency and shared context may make a correct adapter unusable | Genuine device authentication stays separate from native/delegated MCP authentication; exact-utterance matching and fences are retained. The previously requested SSE remains only final-text transport, never simulated model deltas. |
| Claude Fable `claude-fable-5-2` | Reuse durable final replies and existing owner session; separate the native receiver from device polling; prefer one owner connection and delayed SSE headers | An authenticated MCP text write does not prove the intended Dot authored it, and the relay cannot control autonomous response time | The small host subclass reuses the actual owner's subscription and uses a separate native destination, preserving Lens polling. Admission is one native turn per owner. Actual author/latency remains unverified; early SSE exposes explicit post-header errors. |
| Codex Astra `gpt-6.3-astra` | Stable authenticated connection mapping, guarded admission, exact final-response correlation and cancellation-safe late-answer handling | Existing `g2` routing does not prove independent Dot conversations or acceptable native response latency | Existing device IDs supply stable identity; existing owner auth enforces account isolation. The host explicitly shares the supported Dot session instead of inventing a session API, and retains the prior ordering/late-answer regression tests. |

All three considered event-to-reply bridging conditionally possible. Source inspection confirms the missing authentication and transport can be supplied by the current product, while the objections about real Dot behavior remain unresolved. Their design reviews were not represented as code review or device proof.

## Exact boundary and smallest next decisions

There was no observed permission denial, credential error or real-service failure: the task prohibits accessing real accounts, issuing credentials and sending real messages, so these actions were not attempted. The remaining blocker is authorization and runtime evidence, not a discovered absence of MCP Events support.

A local copy of D1 is not the LIVE D1. An existing Dot connected to the LIVE MCP endpoint will write its answer back to LIVE. Merely reproducing or copying its subscription into a local database would not redirect those tool calls, and copying real callback credentials is outside scope. No such copy was attempted.

The smallest subsequent owner decisions are:

1. Whether the expected experience may share the existing Dot's current context. If strict independent per-device Dot memory is required, current owner-level `g2` subscriptions do not establish it and require further product capability evidence.
2. Whether to authorize a harmless real-message experiment with the intended existing Dot and an authorized device credential. Reusing a credential or approving the ordinary pairing flow must be explicit; no credential extraction from phone or browser sessions is proposed.
3. Which reachable host path to authorize. This source could later run against the same deployed relay/storage after the normal approved PR/release sequence; that is not authorized here. A no-deployment experiment would instead need a private local `/v1` facade forwarding to the already-supported deployed device submission/poll APIs, so the Dot's reply stays in the same LIVE relay; that network bridge was not implemented or exercised in this source task.

After those decisions, the smallest proof is one harmless native question, its actual authenticated Dot tool reply and end-to-end timing, followed by one reference to the preceding question. Measure Even App's real deadline and verify that Lens still receives only its own answers. This distinguishes a working native existing-Dot conversation from an authenticated endpoint or successful webhook receipt alone.

All changes remain local and uncommitted. No real Dot/Even account, token issuance, real messages, device, external publication, push, PR or deployment was used.
