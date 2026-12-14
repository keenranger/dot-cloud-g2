# Public MCP connection using the existing Site login

The personal Sites plugin is private to its publisher even when its website is public. Its OpenAI OAuth client is not a generic client registration endpoint. This change adds a separate OAuth-authorized public MCP service without changing the existing native plugin, hosted sign-in routes, companion origin, or account ownership rules.

For the phone and computer instructions, follow the [four-step quick start](../README.md#quick-start). Keep the phone connected to `https://hey-dots-g2.keenranger.chatgpt.site`. Use `https://dots-lens-public-mcp.kghnkl0103.workers.dev/mcp` only in ChatGPT's plugin setup.

## Default user flow

1. In a desktop browser, open **ChatGPT → Plugins → + → Add custom MCP server**. Enter the public MCP URL above, choose OAuth and select CIMD if asked for the registration method. Create and install the plugin, then connect it. Account and workspace restrictions on custom MCP connections still apply.
2. The authorization service displays the validated client, redirect host and permission. Continue in the same tab; there is no code field in the default flow.
3. Browser-bound consent starts an encrypted upstream transaction and an independent S256 PKCE challenge. The browser goes to the fixed Site `/connect/external` page. The existing native **Sign in with ChatGPT** preserves the return path when sign-in is needed.
4. The Site shows the signed-in glasses account and permissions. An explicit same-origin Connect POST issues a ten-minute, single-use proof bound to that PKCE challenge and the configured external audience. Cancel creates no proof. GET and sign-in alone grant nothing.
5. The Site redirects only to the configured public service's `/site/callback`, carrying the proof and transaction state. The public service checks the initiating browser, state, expiry and callback stage, then redeems the proof server-to-server with its verifier. The Site atomically consumes it and returns a revocable, account-scoped relay credential and opaque subject. Missing/wrong verifiers cannot redeem or consume automatic proofs.
6. Our OAuth service issues its own MCP tokens using the maintained Cloudflare provider and returns to the client's already validated callback. A no-script automatic-return page ends the Site form redirect chain first, so Chrome/Safari do not apply its form-action policy to the client callback; a Continue link is the fallback. The user copies no connection code. The service never reuses the Site's OpenAI client ID, session, ID token, or identity headers.
7. The public MCP validates OAuth audience and scope, then forwards only the protocol header, JSON body and delegated relay credential. The Site derives the owner from that credential and runs the existing owner-scoped tools/events. Client-supplied identities are ignored.
8. Select the connected plugin in your Dot and send the dashboard setup message for that public address. Verify the subscription with a typed question and a matching reply on G2 before adding voice.

The Site retains its manual code API under a collapsed advanced control for optional independently configured Google/ChatGPT identity flows. It is not part of the default onboarding. There is one outstanding Site proof per account: starting another approval replaces an unredeemed proof; an interrupted or expired connection must be started again from ChatGPT. Neither creating a connection nor approving its access changes a Dot subscription; only a later explicit subscription does.
The native Sites login is the identity proof in this default flow; Google and a newly registered OpenAI client are **not required**. Hosted external-account login and a real ChatGPT connection remain acceptance gates, not facts proved by local fixtures.

## Boundaries and revocation

- At most ten live external relay grants per Site account, with per-grant and per-account request limits. Grants expire after 90 days. Issue removes expired grants for that owner.
- A Site account has one `g2` subscription. A new external subscription can replace its current Dot. The default subscription lifetime is one hour, with a maximum of 24 hours. The client renews by subscribing again before `refreshBefore`. Verify actual renewal separately from the 90-day account grant.
- Disconnect external connections in the Site deletes outstanding external codes/grants and the current external subscription, preserving devices, conversations and native subscriptions. A stale subscribe settlement cannot deliver future question events once its grant is absent or expired. An HTTP delivery already in flight cannot be recalled.
- Removing a plugin/revoking OAuth in ChatGPT does not call the Site's disconnect operation. A previously created event subscription may live until its granted expiry (at most 24 hours); the Site's disconnect action is the immediate stop. This is disclosed in consent, setup and the privacy addendum.
- The public service persists OAuth metadata and encrypted delegated credentials, not conversation text or microphone audio. Browser responses are not cached. Form documents use `Referrer-Policy: same-origin` so same-origin form POSTs retain their Origin header while cross-origin navigation sends no referrer; the final return page uses `no-referrer`. Automatic proofs travel only through the fixed callback, with no-referrer/no-store responses and PKCE binding; the Site stores hashes. Legacy manual codes are kept in page memory and hidden on page hide/expiry.
- OAuth access tokens: one hour. Refresh grants: 30 days. Dynamic client registration: 90 days, renewable through use. OAuth records can remain until expiry after Site-side disconnection.

## Configuration and publication

`external-mcp/` is an independent Cloudflare Worker. It is **not** a new Sites project and must not be used to deploy the existing Site through Wrangler. The Site continues through its native Sites workflow with project `appgprj_6adb099c2f588191a35d9749cda26f1f` and its existing public audience.

Required public-Worker configuration:

- An authorized personal Cloudflare account and `OAUTH_KV` binding. Wrangler can provision the declared namespace at deployment; review the actual account before creating resources.
- `PUBLIC_ORIGIN`: the exact, deployed public HTTPS origin, with no path/trailing slash. There is no invented production URL or default host.
- `LOGIN_PROVIDER=site` (or unset): uses the existing Sites sign-in proof. No third-party client secret is needed.
- `global_fetch_strictly_public` remains enabled for Client ID Metadata Document resolution. Dynamic client registration is also enabled for compatible clients.
- `fetch_redirect_error` enables redirect rejection on the selected compatibility date. A workerd regression test preserves this runtime requirement.
- The Site's runtime value `EXTERNAL_MCP_ORIGIN` must equal that exact public origin. Until configured, the Site hides external setup and public exchange/MCP operations fail closed.

Release order: prepare the signed source/PR; publish the Site's bridge with external setup disabled; deploy and verify the public OAuth service under its confirmed origin; set the matching Site runtime configuration; test with another real account before advertising availability. Preserve Site audience. Do not share personal files or use a company account to publish the personal service.

Publishing still follows `AGENTS.md`: explicit target/action authorization, a reviewable branch/PR, signed commits, and native Sites save/deploy. The existing Site and separate public Worker were published with user authorization on 14 December 2026. Customer email is outside this task.

## Optional independent identity providers

`LOGIN_PROVIDER=google` adds a Google identity check after the Site ownership proof. It needs a registered Web OAuth client, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and the exact callback `${PUBLIC_ORIGIN}/login/callback`. It requests only `openid`, verifies RS256/issuer/audience/expiry/nonce and discards the raw identity token. It never links by email.

`LOGIN_PROVIDER=chatgpt` similarly uses a **separately registered** `OPENAI_CLIENT_ID`, with the registered token method `none` or `client_secret_basic` (`OPENAI_CLIENT_SECRET` only for the latter). This direct integration currently needs OpenAI's SiWC partner access and a reviewed/published client before external organization members can sign in. The existing Site's client is not reused. Optional provider configuration is server-side; secrets never enter the repository, client bundle, logs or a chat message.

## Verification

Run root tests/typecheck and the official Sites build helper, plus:

```sh
pnpm --dir external-mcp install --frozen-lockfile --ignore-scripts
pnpm --dir external-mcp test
pnpm --dir external-mcp typecheck
pnpm --dir external-mcp build
pnpm --dir external-mcp test:runtime
```

The public Worker build is a Wrangler **dry run**, explicitly scoped to its own config. It is not a deployment. Root tests use actual route code/production SQL with isolated SQLite/D1. Public OAuth tests run the actual provider with in-memory KV and signed synthetic identity tokens; all outbound calls are controlled fixtures. They cover both default Site proof and optional Google flows, DCR, consent/CSRF, PKCE, callback/code replay, token refresh, scope checks and removal of untrusted identity/cookie headers. A separate Miniflare 5/workerd test runs the built Worker with the real compatibility flags and KV, verifies CIMD discovery and metadata resolution, and completes consent, Site-proof exchange and MCP-token issuance with controlled outbound fixtures. Hosted discovery and real-client acceptance still need verification.

Local browser QA uses the native loopback sign-in and disposable data. A temporary local-only MCP origin fixture may be injected for setup controls; remove it before final builds/publication. No fixture URL is shipped in runtime config/UI assets.

Remaining hosted gates: real public metadata/CIMD and token checks, external-account Sites sign-in and automatic approval, installation in a second ChatGPT account, `events/subscribe` callback verification, synthetic question → that user's Dot → matching G2 reply, revocation, and owner isolation. No local check establishes physical G2 or hosted D1 behavior.

References checked on 14 December 2026:

- [Sites plugin access rules](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites)
- [MCP authentication](https://developers.openai.com/plugins/build/auth)
- [MCP Events](https://developers.openai.com/plugins/build/mcp-events)
- [SiWC inside a plugin](https://developers.openai.com/siwc/chatgpt-plugin)
- [SiWC client registration/publication](https://developers.openai.com/siwc/request-client-id)
- [Cloudflare OAuth provider](https://github.com/cloudflare/workers-oauth-provider)
