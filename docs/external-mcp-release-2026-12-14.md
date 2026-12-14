# External MCP release — 14 December 2026

The user authorized the GitHub PR, existing Sites update and independent public MCP deployment. They separately completed the Cloudflare OAuth approval. The personal Cloudflare account's Workers plan was confirmed in its dashboard as **Free / US$0 / current plan** before provisioning. No plan upgrade or billing permission was used.

## Deployed services

- Setup / existing companion relay: https://hey-dots-g2.keenranger.chatgpt.site
- Public MCP: https://dots-lens-public-mcp.kghnkl0103.workers.dev/mcp
- Public connection information: https://dots-lens-public-mcp.kghnkl0103.workers.dev
- Source review: https://github.com/keenranger/dot-cloud-g2/pull/16

Sites v15 uses signed source `f609e734142a74caa16098fa28ba781b9343e0e7`. The runtime configuration was updated to revision 2, setting only `EXTERNAL_MCP_ORIGIN` to the confirmed public origin. The existing pairing encryption secret was preserved. Deployment `appgdep_6b1f63ce78d881919ec75f74844bb46c` succeeded, with native MCP enabled and the existing public audience preserved.

The initial independent Worker deployment was `dd7a152c-9e4b-4d18-a767-aaa1b600a3d2`, from the same application source. Wrangler provisioned its dedicated `OAUTH_KV` namespace. The non-secret account, namespace and public-origin values are retained in `external-mcp/wrangler.jsonc` for reproducible updates; no access tokens or credentials are stored in source.

## Hosted checks

- Authorization-server discovery: HTTP 200, issuer equals the public Worker origin, S256 PKCE, CIMD advertised and dynamic client registration endpoint present.
- Protected-resource discovery: HTTP 200, exact public `/mcp` audience and `g2:connect` permission.
- Unauthenticated initialize: HTTP 401 with a Bearer challenge pointing to protected-resource metadata.
- Public information page: HTTP 200 with the connection instructions.
- Hosted dynamic registration: HTTP 201 for a clearly named deployment-verification client pointing only to the public service's own HTTPS origin. Its authorization page returned HTTP 200, displayed the correct client and Site sign-in instructions, and set a browser-binding cookie with frame protection. No user grant or MCP token was issued by this check.
- Sites production deployment: native tool reported `succeeded`, v15, environment revision 2.

These checks establish deployed endpoints and correct discovery/authentication requirements. They do not establish another person's Sites login, ChatGPT installation, event subscription or physical G2 reply delivery. Existing local evidence is 171 root tests, three provider integration tests, one built-Worker/workerd test, both type checks/builds, and local browser verification. See `external-mcp-onboarding.md` for acceptance boundaries and revocation behavior.

## User setup

1. Sign in with ChatGPT at the setup site and create an **external connection code**, separate from the glasses pairing key.
2. In ChatGPT web, add the public MCP URL above with OAuth. Account/workspace restrictions still apply.
3. Review the actual client's permissions and paste the external code into the consent form. The default flow uses the existing Sites login proof; Google is optional.
4. After plugin tools are available, copy the setup prompt from the site's public-connection section to the intended Dot.
5. Verify a real event and matching reply before treating the connection as complete. Each glasses account supports one Dot subscription. The Site's external-disconnect action stops future tool calls and question events; removing only the ChatGPT plugin can leave an event subscription until its expiry.

The companion keeps using the existing Sites relay origin. The public MCP URL is for ChatGPT's connector configuration only. Free-plan limits apply; there is no promise of unlimited usage or guaranteed delivery beyond the verified boundaries.
