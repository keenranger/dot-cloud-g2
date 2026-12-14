import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

test("built public MCP in workerd advertises CIMD and authorizes with the Site-issued proof", async () => {
  const origin = "https://public-mcp.test";
  const clientId = "https://client.test/mcp.json";
  const configuration = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  let calls = 0;
  let siteChallenge;
  const outbound = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      scriptPath: fileURLToPath(new URL("../dist/index.js", import.meta.url)),
      compatibilityDate: configuration.compatibility_date,
      compatibilityFlags: configuration.compatibility_flags,
      bindings: { PUBLIC_ORIGIN: origin },
      kvNamespaces: ["OAUTH_KV"],
      outboundService: async (request) => {
        outbound.push(request.url);
        if (request.url === clientId)
          return Response.json(
            {
              client_id: clientId,
              client_name: "Fixture MCP client",
              redirect_uris: ["https://chatgpt.com/connector_platform/oauth/callback"],
              token_endpoint_auth_method: "none",
            },
            { headers: { "Cache-Control": "max-age=60" } },
          );
        if (request.url === "https://hey-dots-g2.keenranger.chatgpt.site/api/external-mcp/exchange") {
          const proof = await request.json();
          assert.equal(proof.code, `link_${"a".repeat(64)}`);
          assert.equal(createHash("sha256").update(proof.verifier).digest("base64url"), siteChallenge);
          calls++;
          return Response.json({ token: `mcp_${"b".repeat(64)}`, subject: `site_${"c".repeat(64)}` });
        }
        throw new Error(`Unexpected outbound request: ${request.url}`);
      },
    }),
  );
  try {
    const metadata = await (await mf.dispatchFetch(`${origin}/.well-known/oauth-authorization-server`)).json();
    assert.equal(metadata.client_id_metadata_document_supported, true);
    assert.equal(metadata.registration_endpoint, `${origin}/oauth/register`);
    const verifier = "v".repeat(43);
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: "https://chatgpt.com/connector_platform/oauth/callback",
      response_type: "code",
      scope: "g2:connect",
      state: "test-state",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      resource: `${origin}/mcp`,
    });
    const consent = await mf.dispatchFetch(`${origin}/authorize?${params}`);
    const html = await consent.text();
    assert.equal(consent.status, 200, html);
    assert(html.includes("client.test"));
    const handle = html.match(/name="handle" value="([^"]+)"/)[1];
    const cookies = consent.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const authorized = await mf.dispatchFetch(`${origin}/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { Origin: origin, Cookie: cookies },
      body: new URLSearchParams({ handle, decision: "approve" }),
    });
    assert.equal(
      authorized.status,
      303,
      `${await authorized.clone().text()} (calls=${calls}; paths=${outbound.join(",")})`,
    );
    assert.equal(calls, 0);
    assert(!html.includes('name="code"'));
    const site = new URL(authorized.headers.get("location"));
    assert.equal(site.pathname, "/connect/external");
    siteChallenge = site.searchParams.get("challenge");
    const upstreamCookies = authorized.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const completed = await mf.dispatchFetch(
      `${origin}/site/callback?state=${site.searchParams.get("state")}&code=link_${"a".repeat(64)}`,
      {
        redirect: "manual",
        headers: { Cookie: upstreamCookies },
      },
    );
    assert.equal(completed.status, 200, await completed.clone().text());
    assert.equal(calls, 1);
    const callback = new URL((await completed.text()).match(/href="([^"]+)"/)[1].replaceAll("&#38;", "&"));
    assert.equal(callback.searchParams.get("state"), "test-state");
    const token = await mf.dispatchFetch(`${origin}/oauth/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: callback.searchParams.get("code"),
        client_id: clientId,
        redirect_uri: "https://chatgpt.com/connector_platform/oauth/callback",
        code_verifier: verifier,
        resource: `${origin}/mcp`,
      }),
    });
    assert.equal(token.status, 200, await token.clone().text());
    assert((await token.json()).access_token);
  } finally {
    await mf.dispose();
  }
});
