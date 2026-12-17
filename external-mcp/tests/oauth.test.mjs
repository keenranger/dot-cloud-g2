import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { s256, verifyIdentity, loginUrl } from "../src/identity.ts";
import { loginConfig } from "../src/config.ts";

// Only the Worker base class is adapted. The actual OAuth provider and application handlers run unchanged.
registerHooks({
  resolve(specifier, context, next) {
    return specifier === "cloudflare:workers" ? { url: "test:worker", shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    return url === "test:worker"
      ? { format: "module", source: "export class WorkerEntrypoint {}", shortCircuit: true }
      : next(url, context);
  },
});
const { default: worker, proxyMcp } = await import("../src/index.ts");

class MemoryKV {
  values = new Map();
  async get(key, options) {
    const row = this.values.get(key);
    if (!row || row.until <= Date.now()) return null;
    return options?.type === "json" || options === "json" ? JSON.parse(row.value) : row.value;
  }
  async put(key, value, options = {}) {
    this.values.set(key, {
      value,
      until: options.expirationTtl ? Date.now() + options.expirationTtl * 1000 : Infinity,
    });
  }
  async delete(key) {
    this.values.delete(key);
  }
  async list(options = {}) {
    return {
      keys: [...this.values.keys()].filter((k) => k.startsWith(options.prefix ?? "")).map((name) => ({ name })),
      list_complete: true,
    };
  }
}
const origin = "https://public-mcp.test";
const relay = "https://hey-dots-g2.keenranger.chatgpt.site";
const env = () => ({
  OAUTH_KV: new MemoryKV(),
  PUBLIC_ORIGIN: origin,
  LOGIN_PROVIDER: "google",
  GOOGLE_CLIENT_ID: "test-google-client",
  GOOGLE_CLIENT_SECRET: "test-only-secret",
});
const context = { waitUntil() {}, passThroughOnException() {} };
const keys = await generateKeyPair("RS256", { extractable: true });
const jwk = { ...(await exportJWK(keys.publicKey)), kid: "fixture", alg: "RS256", use: "sig" };

async function identityToken(nonce, claims = {}) {
  return new SignJWT({ nonce, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "fixture" })
    .setIssuer("https://accounts.google.com")
    .setAudience("test-google-client")
    .setSubject("google-subject")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(keys.privateKey);
}

test("Google identity verifies signature, audience, nonce and expiry; SiWC has a distinct registered client", async () => {
  const token = await identityToken("nonce");
  const key = async () => keys.publicKey;
  assert.match(await verifyIdentity(token, "nonce", env(), key), /google-subject/);
  await assert.rejects(verifyIdentity(token, "wrong", env(), key));
  await assert.rejects(verifyIdentity(token, "nonce", { ...env(), GOOGLE_CLIENT_ID: "another-client" }, key));
  const wrongKeys = await generateKeyPair("RS256");
  await assert.rejects(verifyIdentity(token, "nonce", env(), async () => wrongKeys.publicKey));
  const expired = await new SignJWT({ nonce: "nonce" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://accounts.google.com")
    .setAudience("test-google-client")
    .setSubject("test")
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) - 20)
    .sign(keys.privateKey);
  await assert.rejects(verifyIdentity(expired, "nonce", env(), key));
  assert.throws(() => loginConfig({ ...env(), LOGIN_PROVIDER: "chatgpt" }), /registered login client/);
  const openai = { ...env(), LOGIN_PROVIDER: "chatgpt", OPENAI_CLIENT_ID: "test-registered-openai-client" };
  const url = new URL(await loginUrl(openai, "state", "v".repeat(43), "nonce"));
  assert.equal(url.origin, "https://auth.openai.com");
  assert.equal(url.searchParams.get("client_id"), openai.OPENAI_CLIENT_ID);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "openid");
  await assert.rejects(verifyIdentity(token, "nonce", openai, key));
});

for (const provider of ["google", "site"])
  test(`real OAuth provider completes DCR, ${provider} consent/linking, token refresh and isolated MCP forwarding`, async (t) => {
    const bindings = { ...env(), LOGIN_PROVIDER: provider };
    if (provider === "site") {
      delete bindings.GOOGLE_CLIENT_ID;
      delete bindings.GOOGLE_CLIENT_SECRET;
    }
    const jar = new Map();
    let nonce,
      googleChallenge,
      siteChallenge,
      relayRevoked = false,
      exchangeCount = 0,
      forwarded = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, options = {}) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
      if (url === "https://oauth2.googleapis.com/token") {
        const body = new URLSearchParams(options.body);
        assert.equal(await s256(body.get("code_verifier")), googleChallenge);
        assert.equal(body.get("redirect_uri"), `${origin}/login/callback`);
        assert.equal(body.get("client_secret"), bindings.GOOGLE_CLIENT_SECRET);
        return Response.json({ id_token: await identityToken(nonce) });
      }
      if (url === `${relay}/api/external-mcp/exchange`) {
        exchangeCount++;
        const proof = JSON.parse(options.body);
        assert.equal(proof.code, `link_${"a".repeat(64)}`);
        if (provider === "site") assert.equal(await s256(proof.verifier), siteChallenge);
        else assert.equal(proof.verifier, undefined);
        return Response.json({ token: `mcp_${"b".repeat(64)}`, subject: `site_${"c".repeat(64)}` });
      }
      if (url === `${relay}/api/external-mcp`) {
        forwarded++;
        const headers = new Headers(options.headers);
        assert.equal(headers.get("authorization"), `Bearer mcp_${"b".repeat(64)}`);
        assert.equal(headers.get("oai-authenticated-user-id"), null);
        assert.equal(headers.get("cookie"), null);
        assert.equal(headers.get("mcp-protocol-version"), "2025-06-18");
        return relayRevoked
          ? new Response(null, { status: 401 })
          : Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [] } });
      }
      throw new Error(`Unexpected outbound call: ${url}`);
    };
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    async function request(path, init = {}, cookie = true) {
      const headers = new Headers(init.headers);
      if (cookie) headers.set("Cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
      const response = await worker.fetch(new Request(`${origin}${path}`, { ...init, headers }), bindings, context);
      for (const value of response.headers.getSetCookie()) {
        const [pair] = value.split(";");
        const at = pair.indexOf("=");
        const name = pair.slice(0, at),
          content = pair.slice(at + 1);
        content ? jar.set(name, content) : jar.delete(name);
      }
      return response;
    }
    const denied = await request("/mcp", { method: "POST", body: "{}" });
    assert.equal(denied.status, 401);
    assert.match(denied.headers.get("www-authenticate"), /resource_metadata/);
    assert.equal((await request("/oauth/register", { method: "POST", body: "x".repeat(32_769) })).status, 413);
    const metadata = await (await request("/.well-known/oauth-authorization-server")).json();
    assert.equal(metadata.registration_endpoint, `${origin}/oauth/register`);
    const registration = await request("/oauth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Test <script>client</script>",
        redirect_uris: ["https://chatgpt.com/connector_platform/oauth/callback"],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    });
    assert.equal(registration.status, 201, await registration.clone().text());
    const client = await registration.json();
    const verifier = "v".repeat(43);
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: "https://chatgpt.com/connector_platform/oauth/callback",
      scope: "g2:connect offline_access",
      state: "chatgpt-state",
      code_challenge: await s256(verifier),
      code_challenge_method: "S256",
      resource: `${origin}/mcp`,
    });
    const consent = await request(`/authorize?${params}`);
    assert.equal(consent.status, 200, await consent.clone().text());
    assert.equal(consent.headers.get("x-frame-options"), "DENY");
    assert.equal(consent.headers.get("referrer-policy"), "same-origin", "native forms must retain their Origin header");
    const html = await consent.text();
    assert(!html.includes("<script>client"));
    assert(html.includes("chatgpt.com"));
    const handle = html.match(/name="handle" value="([^"]+)"/)[1];
    const form = new URLSearchParams({
      handle,
      decision: "approve",
      ...(provider === "google" ? { code: `link_${"a".repeat(64)}` } : {}),
    });
    assert.equal(
      (await request("/authorize", { method: "POST", body: form, headers: { Origin: "https://evil.test" } })).status,
      403,
    );
    const approved = await request("/authorize", { method: "POST", body: form, headers: { Origin: origin } });
    assert.equal(approved.status, provider === "site" ? 303 : 302, await approved.clone().text());
    let completed = approved;
    if (provider === "google") {
      const google = new URL(approved.headers.get("location"));
      assert.equal(google.origin, "https://accounts.google.com");
      nonce = google.searchParams.get("nonce");
      googleChallenge = google.searchParams.get("code_challenge");
      const callback = `/login/callback?state=${google.searchParams.get("state")}&code=test-google-code`;
      assert.equal((await request(callback, {}, false)).status, 400);
      completed = await request(callback);
      assert.equal(completed.status, 302, await completed.clone().text());
      assert.equal((await request(callback)).status, 400, "upstream callback is single use");
    } else {
      assert(html.includes("sign in with ChatGPT"));
      assert(!html.includes('name="code"'));
      const site = new URL(approved.headers.get("location"));
      assert.equal(site.origin, relay);
      assert.equal(site.pathname, "/connect/external");
      assert.equal(site.searchParams.has("redirect_uri"), false);
      siteChallenge = site.searchParams.get("challenge");
      assert.equal(siteChallenge.length, 43);
      assert.equal(exchangeCount, 0, "nothing granted before the Site approval");
      const callback = `/site/callback?state=${site.searchParams.get("state")}&code=link_${"a".repeat(64)}`;
      assert.equal((await request(callback, {}, false)).status, 400, "callback needs its initiating browser");
      assert.equal((await request(`/site/callback?state=${"x".repeat(43)}&code=link_${"a".repeat(64)}`)).status, 400);
      completed = await request(callback);
      assert.equal(completed.status, 200, await completed.clone().text());
      assert.equal(completed.headers.get("referrer-policy"), "no-referrer", "the final return carries no referrer");
      const completion = await completed.text();
      const destination = completion.match(/href="([^"]+)"/)[1].replaceAll("&#38;", "&");
      assert(completion.includes('http-equiv="refresh"'));
      completed = new Response(null, { status: 302, headers: { Location: destination } });
      assert.equal((await request(callback)).status, 400, "callback is single use");
      assert.equal(
        (await request("/authorize", { method: "POST", body: form, headers: { Origin: origin } })).status,
        400,
        "consent is single use",
      );
      const nextConsent = await request(`/authorize?${params}`);
      const nextHandle = (await nextConsent.text()).match(/name="handle" value="([^"]+)"/)[1];
      const next = await request("/authorize", {
        method: "POST",
        body: new URLSearchParams({ handle: nextHandle, decision: "approve" }),
        headers: { Origin: origin },
      });
      const nextSite = new URL(next.headers.get("location"));
      const canceled = await request(`/site/callback?state=${nextSite.searchParams.get("state")}&error=access_denied`);
      assert.equal(canceled.status, 200);
      const canceledUrl = new URL((await canceled.text()).match(/href="([^"]+)"/)[1].replaceAll("&#38;", "&"));
      assert.equal(canceledUrl.origin, "https://chatgpt.com");
      assert.equal(canceledUrl.searchParams.get("error"), "access_denied");
      assert.equal(canceledUrl.searchParams.get("state"), "chatgpt-state");
    }
    const redirect = new URL(completed.headers.get("location"));
    assert.equal(redirect.origin, "https://chatgpt.com");
    assert.equal(redirect.searchParams.get("state"), "chatgpt-state");
    assert.equal(exchangeCount, 1);
    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code: redirect.searchParams.get("code"),
      client_id: client.client_id,
      redirect_uri: "https://chatgpt.com/connector_platform/oauth/callback",
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    const wrongVerifier = new URLSearchParams(tokenBody);
    wrongVerifier.set("code_verifier", "w".repeat(43));
    assert.equal((await request("/oauth/token", { method: "POST", body: wrongVerifier })).status, 400);
    const tokenResponse = await request("/oauth/token", { method: "POST", body: tokenBody });
    assert.equal(tokenResponse.status, 200, await tokenResponse.clone().text());
    const token = await tokenResponse.json();
    assert(token.access_token);
    assert.equal(token.expires_in, 43_200);
    assert(token.refresh_token);
    const mcpHeaders = {
      Authorization: `Bearer ${token.access_token}`,
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-06-18",
      "oai-authenticated-user-id": "untrusted",
      Cookie: "ignored",
    };
    const call = await request("/mcp", {
      method: "POST",
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(call.status, 200, await call.clone().text());
    assert.equal(forwarded, 1);
    relayRevoked = true;
    const disconnected = await request("/mcp", { method: "POST", headers: mcpHeaders, body: "{}" });
    assert.equal(disconnected.status, 401);
    assert.match(disconnected.headers.get("www-authenticate"), /invalid_token.*resource_metadata/);
    relayRevoked = false;
    const refresh = await request("/oauth/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: token.refresh_token,
        client_id: client.client_id,
        resource: `${origin}/mcp`,
      }),
    });
    assert.equal(refresh.status, 200, await refresh.clone().text());
    assert.equal((await refresh.json()).expires_in, 43_200);
    const stored = JSON.stringify([...bindings.OAUTH_KV.values]);
    assert(!stored.includes(`mcp_${"b".repeat(64)}`), "delegation token is encrypted in OAuth props");
    const insufficient = await proxyMcp(new Request(`${origin}/mcp`, { method: "POST" }), bindings, {
      props: { relayToken: "bad" },
      auth: { scope: [], audience: `${origin}/mcp` },
    });
    assert.equal(insufficient.status, 403);
    assert.equal(
      (await request("/oauth/token", { method: "POST", body: tokenBody })).status,
      400,
      "replaying a used authorization code fails",
    );
    assert.equal(
      (await request("/mcp", { method: "POST", headers: mcpHeaders, body: "{}" })).status,
      401,
      "the provider also revokes tokens after code replay",
    );
  });
