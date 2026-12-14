import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { database } from "../../tests/helpers/d1.mjs";
import { testPairingSecret } from "../../tests/helpers/relay.mjs";
import { s256 } from "../src/identity.ts";

// Both production services run unchanged, with isolated SQL/KV and controlled transport.
globalThis.__siteRoundtripEnv = {};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "cloudflare:workers") return { url: "test:roundtrip-worker", shortCircuit: true };
    const candidate = specifier.startsWith("@/")
      ? new URL(`../../${specifier.slice(2)}`, import.meta.url)
      : specifier.startsWith(".") && context.parentURL?.startsWith("file:")
        ? new URL(specifier, context.parentURL)
        : null;
    if (candidate && !candidate.pathname.match(/\.[a-z]+$/i) && existsSync(`${candidate.pathname}.ts`))
      return { url: `${candidate.href}.ts`, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    return url === "test:roundtrip-worker"
      ? {
          format: "module",
          source: "export class WorkerEntrypoint {}; export const env = globalThis.__siteRoundtripEnv;",
          shortCircuit: true,
        }
      : next(url, context);
  },
});
const { default: worker } = await import("../src/index.ts");
const site = await import("../../app/connect/external/route.ts");
const exchange = await import("../../app/api/external-mcp/exchange/route.ts");
const mcp = await import("../../app/api/external-mcp/route.ts");

class KV {
  values = new Map();
  async get(key, options) {
    const value = this.values.get(key);
    return value === undefined ? null : options?.type === "json" || options === "json" ? JSON.parse(value) : value;
  }
  async put(key, value) {
    this.values.set(key, value);
  }
  async delete(key) {
    this.values.delete(key);
  }
}

test("automatic public OAuth → native Site approval → OAuth token → owner-scoped MCP round trip", async (t) => {
  const origin = "https://public-mcp.test",
    relay = "https://hey-dots-g2.keenranger.chatgpt.site";
  const db = database();
  Object.assign(globalThis.__siteRoundtripEnv, {
    DB: db,
    EXTERNAL_MCP_ORIGIN: origin,
    PAIRING_KEY_ENCRYPTION_KEY: testPairingSecret,
  });
  const bindings = { PUBLIC_ORIGIN: origin, LOGIN_PROVIDER: "site", OAUTH_KV: new KV() };
  const jar = new Map();
  const outbound = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, { ...init, duplex: "half" });
    if (request.url === `${relay}/api/external-mcp/exchange`) return exchange.POST(request);
    if (request.url === `${relay}/api/external-mcp`) return mcp.POST(request);
    throw new Error("Unexpected outbound request");
  };
  t.after(() => {
    globalThis.fetch = outbound;
    db.sqlite.close();
  });
  async function publicRequest(path, init = {}) {
    const headers = new Headers(init.headers);
    headers.set("Cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await worker.fetch(new Request(`${origin}${path}`, { ...init, headers }), bindings, {
      waitUntil() {},
    });
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(";")[0],
        index = pair.indexOf("=");
      const key = pair.slice(0, index),
        content = pair.slice(index + 1);
      content ? jar.set(key, content) : jar.delete(key);
    }
    return response;
  }
  const clientResponse = await publicRequest("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Round-trip fixture",
      redirect_uris: ["https://chatgpt.com/connector_platform/oauth/callback"],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"],
    }),
  });
  assert.equal(clientResponse.status, 201);
  const client = await clientResponse.json(),
    verifier = "v".repeat(43);
  const query = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: client.redirect_uris[0],
    response_type: "code",
    scope: "g2:connect",
    state: "outer-state",
    code_challenge_method: "S256",
    code_challenge: await s256(verifier),
    resource: `${origin}/mcp`,
  });
  const consent = await publicRequest(`/authorize?${query}`);
  const html = await consent.text();
  assert.equal(consent.status, 200);
  assert(!html.includes('name="code"'));
  const handle = html.match(/name="handle" value="([^"]+)"/)[1];
  const start = await publicRequest("/authorize", {
    method: "POST",
    headers: { Origin: origin },
    body: new URLSearchParams({ handle, decision: "approve" }),
  });
  assert.equal(start.status, 303);
  const siteUrl = start.headers.get("location");
  const guest = await site.GET(new Request(siteUrl));
  assert.equal(guest.status, 200);
  assert((await guest.text()).includes("/signin-with-chatgpt?return_to="), "native Sites sign-in is required");
  const signedIn = new Request(siteUrl, {
    headers: { "oai-authenticated-user-id": "roundtrip-alice", "oai-authenticated-user-email": "alice@fixture.test" },
  });
  const approval = await site.GET(signedIn);
  assert.equal(approval.status, 200);
  const fields = new URLSearchParams(new URL(siteUrl).search);
  fields.set("decision", "approve");
  const linked = await site.POST(
    new Request(`${relay}/connect/external`, {
      method: "POST",
      headers: { Origin: relay, "oai-authenticated-user-id": "roundtrip-alice" },
      body: fields,
    }),
  );
  assert.equal(linked.status, 303, await linked.clone().text());
  const back = new URL(linked.headers.get("location"));
  const completed = await publicRequest(`${back.pathname}${back.search}`);
  assert.equal(completed.status, 200, await completed.clone().text());
  const callback = new URL((await completed.text()).match(/href="([^"]+)"/)[1].replaceAll("&#38;", "&"));
  assert.equal(callback.origin, "https://chatgpt.com");
  assert.equal(callback.searchParams.get("state"), "outer-state");
  const tokenResponse = await publicRequest("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: client.client_id,
      redirect_uri: client.redirect_uris[0],
      code: callback.searchParams.get("code"),
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    }),
  });
  assert.equal(tokenResponse.status, 200, await tokenResponse.clone().text());
  const token = await tokenResponse.json();
  const status = await publicRequest("/mcp", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-06-18",
      "oai-authenticated-user-id": "untrusted-bob",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_status", arguments: {} },
    }),
  });
  assert.equal(status.status, 200, await status.clone().text());
  assert(!(await status.json()).error);
  assert.deepEqual(
    db.sqlite
      .prepare("SELECT DISTINCT owner FROM relay_records WHERE kind = 'external-mcp-token'")
      .all()
      .map((r) => r.owner),
    ["roundtrip-alice"],
  );
});
