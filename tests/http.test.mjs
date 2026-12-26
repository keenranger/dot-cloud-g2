import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { database } from "./helpers/d1.mjs";
import { testPairingSecret } from "./helpers/relay.mjs";

// Test-only module resolution: route code and its D1 store run unchanged, with
// Cloudflare's environment injected locally. No HTTP or provider calls escape.
globalThis.__relayTestEnv = {
  PAIRING_KEY_ENCRYPTION_KEY: testPairingSecret,
  LENS_DEPLOYMENT_ORIGIN: "https://lens-test.example",
  GATHER_PROVIDER_ORIGIN: "https://gather-test.example",
};
globalThis.__relayBackground = [];
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") return { url: "relay-test:cloudflare", shortCircuit: true };
    const candidate = specifier.startsWith("@/")
      ? new URL(`../${specifier.slice(2)}`, import.meta.url)
      : specifier.startsWith(".") && context.parentURL?.startsWith("file:")
        ? new URL(specifier, context.parentURL)
        : null;
    if (candidate && !candidate.pathname.match(/\.[a-z]+$/i) && existsSync(`${candidate.pathname}.ts`))
      return { url: `${candidate.href}.ts`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "relay-test:cloudflare")
      return {
        format: "module",
        // waitUntil keeps background tasks so tests can tell they did not delay the response, then await them.
        source:
          "export const env = globalThis.__relayTestEnv; export const waitUntil = (task) => globalThis.__relayBackground.push(task);",
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});
const identity = await import("../app/api/identity/route.ts");
const pairing = await import("../app/api/pairing/route.ts");
const reveal = await import("../app/api/pairing/reveal/route.ts");
const pair = await import("../app/api/device/pair/route.ts");
const utterances = await import("../app/api/device/utterances/route.ts");
const messages = await import("../app/api/device/messages/route.ts");
const status = await import("../app/api/status/route.ts");
const revoke = await import("../app/api/devices/revoke/route.ts");
const conversations = await import("../app/api/conversations/delete/route.ts");
const transcribe = await import("../app/api/device/transcribe/route.ts");
const mcp = await import("../app/mcp/route.ts");
const external = await import("../app/api/external-mcp/route.ts");
const externalConnection = await import("../app/api/external-mcp/connection/route.ts");
const externalExchange = await import("../app/api/external-mcp/exchange/route.ts");
const externalBrowser = await import("../app/connect/external/route.ts");
const { ExternalConnections } = await import("../lib/relay/external.ts");

function ownerRequest(owner, path, body, extra = {}) {
  return new Request(`https://relay.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "oai-authenticated-user-id": owner,
      ...(body === undefined ? {} : { "Content-Type": "application/json", Origin: "https://relay.test" }),
      ...extra,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function deviceRequest(token, path, body, extra = {}) {
  return new Request(`https://relay.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...extra,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function rpc(owner, method, params) {
  const response = await mcp.POST(
    new Request("https://relay.test/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "oai-authenticated-user-id": owner },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  assert.equal(response.status, 200);
  return response.json();
}
async function tool(owner, name, args = {}) {
  const response = await rpc(owner, "tools/call", { name, arguments: args });
  assert(!response.error);
  return response.result;
}
async function provision(owner, spoofOwner) {
  const codeResponse = await pairing.POST(
    ownerRequest(owner, "/api/pairing", { owner: spoofOwner }, { "x-owner-id": spoofOwner }),
  );
  assert.equal(codeResponse.status, 200);
  const { code } = await codeResponse.json();
  const paired = await pair.POST(
    deviceRequest("unused", "/api/device/pair", { code }, { "oai-authenticated-user-id": spoofOwner }),
  );
  assert.equal(paired.status, 200);
  return paired.json();
}

test("HTTP and actual D1 isolate two signed-in tenants, ignoring body and device header owner spoofing", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  // Legacy single-owner/shared-key values cannot silently restrict or fund other users.
  globalThis.__relayTestEnv.RELAY_OWNER_ID = "alice";
  globalThis.__relayTestEnv.OPENAI_API_KEY = "must-never-reach-a-provider";
  const sent = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).hostname, "connectors.api.openai.com");
    const payload = JSON.parse(options.body);
    if (payload.type === "verification") return Response.json({ challenge: payload.challenge });
    sent.push({ url: String(url), payload });
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  });
  for (const user of ["alice", "bob"]) {
    const response = await identity.GET(ownerRequest(user, "/api/identity"));
    assert.deepEqual(await response.json(), { userId: user, ownerConfigured: true, ownerAuthorized: true });
  }
  assert.equal((await identity.GET(new Request("https://relay.test/api/identity"))).status, 401);
  const alice = await provision("alice", "bob");
  const bob = await provision("bob", "alice");
  const secret = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
  const subscriptions = new Map();
  for (const user of ["alice", "bob"]) {
    const subscription = await rpc(user, "events/subscribe", {
      name: "utterance.created",
      arguments: { session_id: "g2" },
      delivery: { mode: "webhook", url: `https://connectors.api.openai.com/${user}`, secret },
    });
    assert(!subscription.error);
    subscriptions.set(user, subscription.result.id);
  }
  assert.notEqual(subscriptions.get("alice"), subscriptions.get("bob"));
  const id = randomUUID();
  for (const [user, paired, other] of [
    ["alice", alice, "bob"],
    ["bob", bob, "alice"],
  ]) {
    const response = await utterances.POST(
      deviceRequest(
        paired.token,
        "/api/device/utterances",
        { id, text: `${user} 전용 질문` },
        { "oai-authenticated-user-id": other, "x-owner-id": other },
      ),
    );
    assert.equal(response.status, 200);
    const pending = await tool(user, "get_pending_utterances");
    assert.deepEqual(
      JSON.parse(pending.content[0].text).utterances.map((item) => item.text),
      [`${user} 전용 질문`],
    );
  }
  assert.deepEqual(
    sent.map((event) => [new URL(event.url).pathname, event.payload.data.text]),
    [
      ["/alice", "alice 전용 질문"],
      ["/bob", "bob 전용 질문"],
    ],
  );
  const foreignOnly = randomUUID();
  await utterances.POST(
    deviceRequest(alice.token, "/api/device/utterances", { id: foreignOnly, text: "alice 비공개" }),
  );
  assert.equal((await tool("bob", "reply_to_g2", { utterance_id: foreignOnly, text: "침입" })).isError, true);
  assert.equal(
    (await tool("bob", "reply_to_g2", { owner: "alice", utterance_id: foreignOnly, text: "침입" })).isError,
    true,
  );
  for (const user of ["alice", "bob"]) {
    assert(!(await tool(user, "reply_to_g2", { utterance_id: id, text: `${user} 전용 답변` })).isError);
    const own = user === "alice" ? alice : bob;
    const result = await messages.GET(
      deviceRequest(own.token, "/api/device/messages", undefined, {
        "oai-authenticated-user-id": user === "alice" ? "bob" : "alice",
      }),
    );
    assert.deepEqual(
      (await result.json()).messages.map((message) => message.text),
      [`${user} 전용 답변`],
    );
    const snapshot = await status.GET(ownerRequest(user, "/api/status"));
    const value = await snapshot.json();
    assert.equal(value.deviceCount, 1);
    assert.equal(value.subscribed, true);
    assert.equal(value.sttConfigured, false);
    assert.equal(value.transcriptionMode, "phone_direct_soniox");
    assert.equal(value.phoneKeyConfigured, null);
  }
  const messageId = randomUUID();
  for (const user of ["alice", "bob"])
    assert(!(await tool(user, "send_message_to_g2", { message_id: messageId, text: `${user} 전용 알림` })).isError);
  for (const [user, paired] of [
    ["alice", alice],
    ["bob", bob],
  ]) {
    const result = await messages.GET(deviceRequest(paired.token, "/api/device/messages"));
    assert.deepEqual(
      new Set((await result.json()).messages.map((message) => message.text)),
      new Set([`${user} 전용 답변`, `${user} 전용 알림`]),
    );
  }
  await rpc("alice", "events/unsubscribe", {
    name: "utterance.created",
    arguments: { session_id: "g2" },
    delivery: { mode: "webhook", url: "https://connectors.api.openai.com/alice" },
  });
  assert.equal((await (await status.GET(ownerRequest("alice", "/api/status"))).json()).subscribed, false);
  assert.equal((await (await status.GET(ownerRequest("bob", "/api/status"))).json()).subscribed, true);
  const anotherCode = await (await pairing.POST(ownerRequest("alice", "/api/pairing", {}))).json();
  assert.equal(
    (await pair.POST(deviceRequest("unused", "/api/device/pair", { code: anotherCode.code, owner: "bob" }))).status,
    400,
  );
  assert.equal(
    (
      await utterances.POST(
        deviceRequest(alice.token, "/api/device/utterances", {
          id: randomUUID(),
          text: "다른 사용자로 쓰기",
          owner: "bob",
        }),
      )
    ).status,
    400,
  );
  await revoke.POST(ownerRequest("bob", "/api/devices/revoke", { deviceId: alice.deviceId }));
  assert.equal((await messages.GET(deviceRequest(alice.token, "/api/device/messages"))).status, 200);
  await revoke.POST(ownerRequest("bob", "/api/devices/revoke", { all: true }));
  assert.equal((await messages.GET(deviceRequest(bob.token, "/api/device/messages"))).status, 401);
  assert.equal((await messages.GET(deviceRequest(alice.token, "/api/device/messages"))).status, 200);
  assert.equal((await messages.GET(ownerRequest("alice", "/api/device/messages"))).status, 401);
  const speech = await transcribe.POST(deviceRequest(alice.token, "/api/device/transcribe", {}));
  assert.equal(speech.status, 503);
  assert.match((await speech.json()).error, /Per-user/);
});

test("connection key state is Sites-owner scoped metadata; reveal is explicit, same-origin, no-store and owner-only", async (t) => {
  globalThis.__relayTestEnv.DB = database();
  t.after(() => globalThis.__relayTestEnv.DB.sqlite.close());
  assert.equal((await pairing.GET(new Request("https://relay.test/api/pairing"))).status, 401);
  const anonymous = { method: "POST", headers: { Origin: "https://relay.test" } };
  assert.equal((await reveal.POST(new Request("https://relay.test/api/pairing/reveal", anonymous))).status, 401);
  assert.deepEqual(await (await pairing.GET(ownerRequest("alice", "/api/pairing"))).json(), { active: null });
  const issued = await (await pairing.POST(ownerRequest("alice", "/api/pairing", {}))).json();
  assert.deepEqual(Object.keys(issued).sort(), ["code", "createdAt"]);
  const stateResponse = await pairing.GET(ownerRequest("alice", "/api/pairing", undefined, { "x-owner-id": "bob" }));
  assert.equal(stateResponse.headers.get("Cache-Control"), "no-store");
  const state = await stateResponse.json();
  assert.deepEqual(state.active, {
    fingerprint: state.active.fingerprint,
    createdAt: issued.createdAt,
    revealable: true,
    expiresAt: null,
  });
  assert(!JSON.stringify(state).includes(issued.code));
  assert.deepEqual(await (await pairing.GET(ownerRequest("bob", "/api/pairing"))).json(), { active: null });
  // Reveal requires the page's own origin; a cross-site or originless POST is refused.
  for (const origin of [undefined, "https://evil.test"]) {
    const headers = { "oai-authenticated-user-id": "alice", ...(origin ? { Origin: origin } : {}) };
    const refused = await reveal.POST(
      new Request("https://relay.test/api/pairing/reveal", { method: "POST", headers }),
    );
    assert.equal(refused.status, 403);
    assert(!(await refused.text()).includes(issued.code));
  }
  const shown = await reveal.POST(ownerRequest("alice", "/api/pairing/reveal", {}, { "x-owner-id": "bob" }));
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await shown.json(), { code: issued.code, fingerprint: state.active.fingerprint });
  const bobs = await reveal.POST(
    ownerRequest("bob", "/api/pairing/reveal", {}, { "oai-authenticated-user-id": "bob" }),
  );
  assert.equal(bobs.status, 404);
  assert(!(await bobs.text()).includes(issued.code));
  const first = await (await pair.POST(deviceRequest("unused", "/api/device/pair", { code: issued.code }))).json();
  const second = await (await pair.POST(deviceRequest("unused", "/api/device/pair", { code: issued.code }))).json();
  assert.deepEqual(Object.keys(first).sort(), ["deviceId", "token"]);
  assert.notEqual(first.token, second.token);
  // Rotating invalidates the old key; existing devices remain.
  const replacement = await (await pairing.POST(ownerRequest("alice", "/api/pairing", {}))).json();
  assert.equal((await pair.POST(deviceRequest("unused", "/api/device/pair", { code: issued.code }))).status, 400);
  assert.equal(
    (await (await reveal.POST(ownerRequest("alice", "/api/pairing/reveal", {}))).json()).code,
    replacement.code,
  );
  assert.equal((await (await status.GET(ownerRequest("alice", "/api/status"))).json()).deviceCount, 2);
  assert.equal((await pair.POST(deviceRequest("unused", "/api/device/pair", { code: replacement.code }))).status, 200);
  // Withdrawing is same-origin, stops new pairing and keeps devices.
  const withdrawRequest = (headers) =>
    new Request("https://relay.test/api/pairing", {
      method: "DELETE",
      headers: { "oai-authenticated-user-id": "alice", ...headers },
    });
  assert.equal((await pairing.DELETE(withdrawRequest({}))).status, 403);
  assert.equal((await pair.POST(deviceRequest("unused", "/api/device/pair", { code: replacement.code }))).status, 200);
  assert.deepEqual(await (await pairing.DELETE(withdrawRequest({ Origin: "https://relay.test" }))).json(), {
    withdrawn: true,
  });
  assert.equal((await pair.POST(deviceRequest("unused", "/api/device/pair", { code: replacement.code }))).status, 400);
  assert.equal((await reveal.POST(ownerRequest("alice", "/api/pairing/reveal", {}))).status, 404);
  assert.equal((await (await status.GET(ownerRequest("alice", "/api/status"))).json()).deviceCount, 4);
  assert.equal((await messages.GET(deviceRequest(first.token, "/api/device/messages"))).status, 200);
});

test("without the connection-key secret, issue and reveal fail closed while pairing, status and the old key keep working", async (t) => {
  globalThis.__relayTestEnv.DB = database();
  const configured = globalThis.__relayTestEnv.PAIRING_KEY_ENCRYPTION_KEY;
  t.after(() => {
    globalThis.__relayTestEnv.PAIRING_KEY_ENCRYPTION_KEY = configured;
    globalThis.__relayTestEnv.DB.sqlite.close();
  });
  const issued = await (await pairing.POST(ownerRequest("alice", "/api/pairing", {}))).json();
  for (const value of [undefined, "not-a-key"]) {
    globalThis.__relayTestEnv.PAIRING_KEY_ENCRYPTION_KEY = value;
    assert.equal((await pairing.POST(ownerRequest("alice", "/api/pairing", {}))).status, 503);
    const shown = await reveal.POST(ownerRequest("alice", "/api/pairing/reveal", {}));
    assert.equal(shown.status, 503);
    assert(!(await shown.text()).includes(issued.code));
    assert.equal((await pair.POST(deviceRequest("unused", "/api/device/pair", { code: issued.code }))).status, 200);
    assert.equal((await status.GET(ownerRequest("alice", "/api/status"))).status, 200);
    assert.equal((await (await pairing.GET(ownerRequest("alice", "/api/pairing"))).json()).active.revealable, true);
  }
  // A key sealed under one secret is reported unrecoverable under another, and is not removed.
  globalThis.__relayTestEnv.PAIRING_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  assert.equal((await pairing.POST(ownerRequest("alice", "/api/pairing", {}))).status, 200);
  const sealedUnderOther = await (await pairing.GET(ownerRequest("alice", "/api/pairing"))).json();
  globalThis.__relayTestEnv.PAIRING_KEY_ENCRYPTION_KEY = configured;
  assert.equal((await reveal.POST(ownerRequest("alice", "/api/pairing/reveal", {}))).status, 409);
  assert.deepEqual(await (await pairing.GET(ownerRequest("alice", "/api/pairing"))).json(), sealedUnderOther);
});

test("MCP 2026-07-28 requests with per-request _meta subscribe, clamp TTL, and return complete results", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  let challenge = (payload) => payload.challenge;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    return Response.json({ challenge: challenge(payload) });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  });
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
    "io.modelcontextprotocol/clientInfo": { name: "chatgpt", version: "1" },
  };
  const discover = await rpc("carol", "server/discover", { _meta });
  assert.equal(discover.result.resultType, "complete");
  assert.deepEqual(discover.result.supportedVersions, ["2026-07-28"]);
  assert.deepEqual(discover.result.capabilities, { tools: {}, events: {} });
  assert.equal(discover.result._meta["io.modelcontextprotocol/serverInfo"].name, "even-g2-cloud-relay");
  for (const method of ["tools/list", "events/list"])
    assert.equal((await rpc("carol", method, { _meta })).result.resultType, "complete");
  const secret = `whsec_${Buffer.alloc(32, 7).toString("base64")}`;
  const subscribe = {
    _meta,
    name: "utterance.created",
    arguments: { session_id: "g2" },
    delivery: { mode: "webhook", url: "https://connectors.api.openai.com/carol", secret },
    cursor: null,
    ttlMs: 7 * 86_400_000,
  };
  const before = Date.now();
  const subscription = await rpc("carol", "events/subscribe", subscribe);
  assert(!subscription.error, JSON.stringify(subscription.error));
  assert.equal(subscription.result.resultType, "complete");
  const granted = Date.parse(subscription.result.refreshBefore) - before;
  assert(granted <= 86_400_000 + 5_000 && granted >= 86_400_000 - 5_000);
  assert.equal(subscription.result.cursor, null);
  const status = await rpc("carol", "tools/call", { _meta, name: "get_status", arguments: {} });
  assert.equal(status.result.resultType, "complete");
  assert.equal(JSON.parse(status.result.content[0].text).subscribed, true);
  challenge = () => "wrong";
  const failed = await rpc("carol", "events/subscribe", {
    ...subscribe,
    delivery: { ...subscribe.delivery, url: "https://connectors.api.openai.com/other" },
  });
  assert.equal(failed.error.code, -32015);
  assert.equal(failed.error.data.reason, "challenge_failed");
  const unsubscribe = await rpc("carol", "events/unsubscribe", {
    _meta,
    name: "utterance.created",
    arguments: { session_id: "g2" },
    delivery: { mode: "webhook", url: "https://connectors.api.openai.com/carol" },
  });
  assert.deepEqual(unsubscribe.result, { resultType: "complete" });
  assert.equal(JSON.parse((await tool("carol", "get_status")).content[0].text).subscribed, false);
});

test("get_status reports unknown phone key and does not claim speech readiness", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  t.after(() => db.sqlite.close());
  const listed = await rpc("dave", "tools/list", {});
  const { description } = listed.result.tools.find((t) => t.name === "get_status");
  assert.match(description, /phone_direct_soniox/);
  assert.match(description, /sttConfigured refers only to legacy server-side transcription/);
  assert.match(description, /Do not infer phone speech readiness/);
  const value = JSON.parse((await tool("dave", "get_status")).content[0].text);
  assert.equal(value.sttConfigured, false);
  assert.equal(value.transcriptionMode, "phone_direct_soniox");
  assert.equal(value.phoneKeyConfigured, null);
  assert(!/soniox_api_key|apiKey|audio/i.test(JSON.stringify(value)));
});

test("conversation deletion is same-origin Sites owner only, strict, and ignores body owner spoofing", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  t.after(() => db.sqlite.close());
  const alice = await provision("alice");
  const bob = await provision("bob");
  for (const [paired, text] of [
    [alice, "alice 질문"],
    [bob, "bob 질문"],
  ])
    assert.equal(
      (await utterances.POST(deviceRequest(paired.token, "/api/device/utterances", { id: randomUUID(), text }))).status,
      200,
    );
  const initial = await (await messages.GET(deviceRequest(alice.token, "/api/device/messages"))).json();
  assert.deepEqual(Object.keys(initial), ["messages", "conversation_revision", "retention_cutoff"]);
  assert.deepEqual(initial.messages, []);
  assert.equal(initial.conversation_revision, 0);
  assert.equal(new Date(initial.retention_cutoff).toISOString(), initial.retention_cutoff);
  const remove = (request) => conversations.POST(request);
  assert.equal(
    (await remove(ownerRequest("alice", "/api/conversations/delete", { all: true }, { Origin: "https://evil.test" })))
      .status,
    403,
  );
  assert.equal(
    (
      await remove(
        new Request("https://relay.test/api/conversations/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://relay.test" },
          body: JSON.stringify({ all: true }),
        }),
      )
    ).status,
    401,
  );
  assert.equal((await remove(ownerRequest("alice", "/api/conversations/delete", {}))).status, 400);
  assert.equal(
    (await remove(ownerRequest("alice", "/api/conversations/delete", { all: true, owner: "bob" }))).status,
    400,
  );
  assert.equal(
    (
      await remove(
        deviceRequest(alice.token, "/api/conversations/delete", { all: true }, { Origin: "https://relay.test" }),
      )
    ).status,
    401,
  );
  const deleted = await remove(
    ownerRequest("alice", "/api/conversations/delete", { all: true }, { "x-owner-id": "bob" }),
  );
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: true, utterances: 1, messages: 0, conversation_revision: 1 });
  assert.equal((await (await status.GET(ownerRequest("alice", "/api/status"))).json()).pendingCount, 0);
  assert.equal((await (await status.GET(ownerRequest("bob", "/api/status"))).json()).pendingCount, 1);
  assert.equal((await (await status.GET(ownerRequest("alice", "/api/status"))).json()).deviceCount, 1);
  assert.equal(
    (await (await messages.GET(deviceRequest(alice.token, "/api/device/messages"))).json()).conversation_revision,
    1,
  );
  assert.equal(
    (await (await messages.GET(deviceRequest(bob.token, "/api/device/messages"))).json()).conversation_revision,
    0,
  );
});

test("MCP retention tool is fixed policy, counts only, and rate limited per caller", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  t.after(() => db.sqlite.close());
  db.sqlite
    .prepare("INSERT INTO relay_records (owner,kind,id,value,expires_at) VALUES ('alice','message','old',?,NULL)")
    .run(JSON.stringify({ text: "오래된 비밀", createdAt: "2020-01-01T00:00:00.000Z" }));
  const listed = await rpc("erin", "tools/list", {});
  const definition = listed.result.tools.find((item) => item.name === "enforce_conversation_retention");
  assert.deepEqual(definition.inputSchema.properties, {});
  assert.equal(definition.inputSchema.additionalProperties, false);
  const rejected = await tool("erin", "enforce_conversation_retention", { owner: "alice", cutoff: "2030-01-01" });
  assert.equal(rejected.isError, true);
  const text = (await tool("erin", "enforce_conversation_retention")).content[0].text;
  assert(!text.includes("비밀") && !text.includes("alice"));
  const result = JSON.parse(text);
  assert.equal(result.deleted, 1);
  assert.equal(result.more, false);
  assert.equal(result.retentionDays, 30);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM relay_records WHERE kind = 'message'").get().n, 0);
  for (let n = 0; n < 5; n++) assert(!(await tool("erin", "enforce_conversation_retention")).isError);
  const limited = await tool("erin", "enforce_conversation_retention");
  assert.equal(limited.isError, true);
  assert.match(limited.content[0].text, /Rate limit/);
});

test("one MCP retention call stays within the D1 per-invocation query budget at its 20,000-row bound", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  t.after(() => db.sqlite.close());
  const insert = db.sqlite.prepare("INSERT INTO relay_records (owner,kind,id,value,expires_at) VALUES (?,?,?,?,NULL)");
  db.sqlite.exec("BEGIN");
  for (let n = 0; n < 20_500; n++)
    insert.run(
      `owner${n % 5}`,
      "message",
      `m${n}`,
      JSON.stringify({ text: "x", createdAt: "2020-01-01T00:00:00.000Z" }),
    );
  db.sqlite.exec("COMMIT");
  const prepare = db.prepare.bind(db);
  let statements = 0;
  db.prepare = (sql) => {
    statements++;
    return prepare(sql);
  };
  const first = JSON.parse((await tool("frank", "enforce_conversation_retention")).content[0].text);
  // Rate-limit upsert plus 20 bounded fence + delete batches; D1 Free allows 50 queries per Worker invocation.
  assert.equal(statements, 41);
  assert.deepEqual([first.deleted, first.more], [20_000, true]);
  statements = 0;
  const second = JSON.parse((await tool("frank", "enforce_conversation_retention")).content[0].text);
  assert.deepEqual([second.deleted, second.more, statements], [500, false, 3]);
});

test("MCP acknowledgement and final reach the device poll, which never waits for a blocked callback", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  const release = Promise.withResolvers();
  const attempted = Promise.withResolvers();
  const delivered = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).hostname, "connectors.api.openai.com");
    const payload = JSON.parse(options.body);
    if (payload.type === "verification") return Response.json({ challenge: payload.challenge });
    delivered.push(payload.data.utterance_id);
    attempted.resolve();
    await release.promise;
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    release.resolve();
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  });
  const listed = await rpc("alice", "tools/list", {});
  const ack = listed.result.tools.find((item) => item.name === "acknowledge_g2_utterance");
  assert.deepEqual(ack.inputSchema.required, ["utterance_id", "text"]);
  assert.equal(ack.inputSchema.properties.text.maxLength, 500);
  const alice = await provision("alice", "bob");
  const bob = await provision("bob", "alice");
  // Stored before any subscription, so the first callback attempt is made by a poll.
  const id = randomUUID();
  assert.equal(
    (await utterances.POST(deviceRequest(alice.token, "/api/device/utterances", { id, text: "자료 찾아줘" }))).status,
    200,
  );
  const subscribed = await rpc("alice", "events/subscribe", {
    name: "utterance.created",
    arguments: { session_id: "g2" },
    delivery: {
      mode: "webhook",
      url: "https://connectors.api.openai.com/alice",
      secret: `whsec_${Buffer.alloc(32, 7).toString("base64")}`,
    },
  });
  assert(!subscribed.error);
  assert.equal((await tool("bob", "acknowledge_g2_utterance", { utterance_id: id, text: "침입" })).isError, true);
  const acked = await tool("alice", "acknowledge_g2_utterance", { utterance_id: id, text: "자료를 찾아볼게요." });
  assert.equal(JSON.parse(acked.content[0].text).stored_for_g2, true);
  globalThis.__relayBackground = [];
  const first = await (await messages.GET(deviceRequest(alice.token, "/api/device/messages"))).json();
  // The response carried the acknowledgement while the callback attempt it started is still blocked.
  assert.deepEqual(
    first.messages.map((m) => [m.message_id, m.stage, m.seq, m.text]),
    [[`ack_${id}`, "ack", 1, "자료를 찾아볼게요."]],
  );
  assert.equal(globalThis.__relayBackground.length, 1);
  await attempted.promise;
  assert.deepEqual(delivered, [id]);
  assert.deepEqual((await (await messages.GET(deviceRequest(bob.token, "/api/device/messages"))).json()).messages, []);
  assert(!(await tool("alice", "reply_to_g2", { utterance_id: id, text: "찾은 자료입니다." })).isError);
  const late = await tool("alice", "acknowledge_g2_utterance", { utterance_id: id, text: "자료를 찾아볼게요." });
  assert.equal(late.isError, undefined);
  const second = await (await messages.GET(deviceRequest(alice.token, "/api/device/messages"))).json();
  assert.deepEqual(
    second.messages.map((m) => [m.message_id, m.stage, m.text]),
    [
      [`ack_${id}`, "ack", "자료를 찾아볼게요."],
      [`reply_${id}`, "final", "찾은 자료입니다."],
    ],
  );
  release.resolve();
  await Promise.all(globalThis.__relayBackground);
  // The callback settled after the reply; the answered utterance stays answered and nothing was sent twice.
  assert.deepEqual(delivered, [id]);
  assert.equal(JSON.parse((await tool("alice", "get_pending_utterances")).content[0].text).utterances.length, 0);
});

test("ordinary MCP clients initialize, negotiate a version and keep their response envelope", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  t.after(() => db.sqlite.close());
  async function call(method, params, protocol, authenticated = true) {
    return mcp.POST(
      new Request("https://relay.test/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authenticated ? { "oai-authenticated-user-id": "external-user" } : {}),
          ...(protocol ? { "MCP-Protocol-Version": protocol } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 21, method, ...(params ? { params } : {}) }),
      }),
    );
  }
  const params = {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "ordinary-client", version: "1" },
  };
  const initialized = await (await call("initialize", params)).json();
  assert.equal(initialized.error, undefined);
  assert.equal(initialized.result.protocolVersion, "2025-06-18");
  assert.equal(initialized.result.resultType, undefined);
  assert.deepEqual(initialized.result.capabilities, { tools: {}, events: {} });
  const negotiated = await (await call("initialize", { ...params, protocolVersion: "future-client-version" })).json();
  assert.equal(negotiated.result.protocolVersion, "2025-06-18");
  const listed = await (await call("tools/list", {}, "2025-06-18")).json();
  assert(listed.result.tools.some((tool) => tool.name === "reply_to_g2"));
  assert.equal(listed.result.resultType, undefined);
  const events = await (await call("events/list", {}, "2025-06-18")).json();
  assert.equal(events.result.events[0].name, "utterance.created");
  assert.equal(events.result.resultType, undefined);
  assert.deepEqual((await (await call("ping", {}, "2025-06-18")).json()).result, {});
  assert.equal((await call("initialize", params, undefined, false)).status, 401);
  const invalid = await (await call("initialize", { ...params, protocolVersion: 1 })).json();
  assert.equal(invalid.error.code, -32602);
});

test("external connection proves a Site owner once, isolates tools, and revokes calls and future events", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  globalThis.__relayTestEnv.EXTERNAL_MCP_ORIGIN = "https://public-mcp.test";
  const originalFetch = globalThis.fetch;
  let events = 0;
  globalThis.fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    if (payload.type === "verification") return Response.json({ challenge: payload.challenge });
    events++;
    return new Response(null, { status: 204 });
  };
  t.after(() => {
    db.sqlite.close();
    globalThis.fetch = originalFetch;
    delete globalThis.__relayTestEnv.EXTERNAL_MCP_ORIGIN;
  });
  const alice = await provision("alice"),
    bob = await provision("bob");
  const path = "/api/external-mcp/connection";
  assert.equal(
    (await externalConnection.POST(ownerRequest("alice", path, {}, { Origin: "https://evil.test" }))).status,
    403,
  );
  assert.equal(
    (
      await externalConnection.POST(
        new Request(`https://relay.test${path}`, { method: "POST", headers: { Origin: "https://relay.test" } }),
      )
    ).status,
    401,
  );
  const { code } = await (await externalConnection.POST(ownerRequest("alice", path, {}))).json();
  assert(!JSON.stringify(db.sqlite.prepare("SELECT * FROM relay_records").all()).includes(code));
  const exchangeRequest = (code) =>
    new Request("https://relay.test/api/external-mcp/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
  const exchanged = await externalExchange.POST(exchangeRequest(code));
  assert.equal(exchanged.status, 200);
  assert.equal(exchanged.headers.get("cache-control"), "no-store");
  const { token, subject } = await exchanged.json();
  assert.match(subject, /^site_[a-f0-9]{64}$/);
  assert(!subject.includes("alice"));
  assert(!JSON.stringify(db.sqlite.prepare("SELECT * FROM relay_records").all()).includes(token));
  assert.equal((await externalExchange.POST(exchangeRequest(code))).status, 401);
  assert.equal((await (await externalConnection.GET(ownerRequest("bob", path))).json()).connectionCount, 0);
  async function call(method, params = {}, headers = {}) {
    return external.POST(
      new Request("https://relay.test/api/external-mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "MCP-Protocol-Version": "2025-06-18",
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
  }
  assert.equal((await external.POST(ownerRequest("alice", "/api/external-mcp", {}))).status, 403);
  const id = randomUUID();
  await utterances.POST(deviceRequest(alice.token, "/api/device/utterances", { id, text: "alice question" }));
  await utterances.POST(deviceRequest(bob.token, "/api/device/utterances", { id: randomUUID(), text: "bob question" }));
  const pending = await (
    await call("tools/call", { name: "get_pending_utterances", arguments: {} }, { "oai-authenticated-user-id": "bob" })
  ).json();
  assert.deepEqual(
    JSON.parse(pending.result.content[0].text).utterances.map((u) => u.utterance_id),
    [id],
  );
  const subscribed = await (
    await call("events/subscribe", {
      name: "utterance.created",
      arguments: { session_id: "g2" },
      delivery: {
        mode: "webhook",
        url: "https://connectors.api.openai.com/alice",
        secret: `whsec_${Buffer.alloc(32, 7).toString("base64")}`,
      },
    })
  ).json();
  assert(!subscribed.error);
  await utterances.POST(
    deviceRequest(alice.token, "/api/device/utterances", { id: randomUUID(), text: "before disconnect" }),
  );
  assert.equal(events, 1);
  // Preserve a snapshot to emulate a subscribe that settles just after a concurrent revoke.
  const snapshot = db.sqlite
    .prepare("SELECT * FROM relay_records WHERE owner = 'alice' AND kind = 'subscription'")
    .get();
  await externalConnection.DELETE(
    new Request(`https://relay.test${path}`, {
      method: "DELETE",
      headers: {
        Origin: "https://relay.test",
        "oai-authenticated-user-id": "alice",
      },
    }),
  );
  assert.equal((await call("tools/list")).status, 401);
  db.sqlite
    .prepare("INSERT OR REPLACE INTO relay_records VALUES (?,?,?,?,?)")
    .run(snapshot.owner, snapshot.kind, snapshot.id, snapshot.value, snapshot.expires_at);
  await utterances.POST(
    deviceRequest(alice.token, "/api/device/utterances", { id: randomUUID(), text: "after disconnect" }),
  );
  assert.equal(events, 1, "a late stale subscription must not deliver after its grant was revoked");
  assert.equal(JSON.parse((await tool("alice", "get_status")).content[0].text).subscribed, false);
  assert.equal((await messages.GET(deviceRequest(alice.token, "/api/device/messages"))).status, 200);
  assert.equal((await messages.GET(deviceRequest(bob.token, "/api/device/messages"))).status, 200);
});

test("external codes and grants expire at the boundary and owner revocation keeps native subscriptions", async (t) => {
  const db = database();
  t.after(() => db.sqlite.close());
  let now = 100_000;
  const links = new ExternalConnections(db, "https://public-mcp.test", () => now);
  const { code } = await links.issue("alice");
  now += 10 * 60_000;
  await assert.rejects(links.exchange(code), /invalid or expired/);
  const fresh = await links.issue("alice");
  const otherAudience = new ExternalConnections(db, "https://other-mcp.test", () => now);
  await assert.rejects(otherAudience.exchange(fresh.code), /invalid or expired/);
  const { token } = await links.exchange(fresh.code);
  const request = new Request("https://relay.test/api/external-mcp", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await links.authenticate(request)).owner, "alice");
  now += 90 * 86_400_000;
  await assert.rejects(links.authenticate(request), /expired or was disconnected/);
  db.sqlite
    .prepare("INSERT INTO relay_records VALUES ('alice','subscription','g2',?,?)")
    .run(JSON.stringify({ id: "native", expiresAt: now + 1000 }), now + 1000);
  await links.revoke("alice");
  assert.equal(
    JSON.parse(db.sqlite.prepare("SELECT value FROM relay_records WHERE kind = 'subscription'").get().value).id,
    "native",
  );
});

test("browser linking uses native login, explicit same-origin consent and a fixed PKCE-bound callback", async (t) => {
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  globalThis.__relayTestEnv.EXTERNAL_MCP_ORIGIN = "https://public-mcp.test";
  t.after(() => {
    db.sqlite.close();
    delete globalThis.__relayTestEnv.EXTERNAL_MCP_ORIGIN;
  });
  const verifier = "v".repeat(43);
  const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString(
    "base64url",
  );
  const flow = new URLSearchParams({ state: "s".repeat(43), challenge, lang: "ko" });
  const path = `/connect/external?${flow}`;
  const guest = await externalBrowser.GET(new Request(`https://relay.test${path}`));
  assert.equal(guest.status, 200);
  const guestHtml = await guest.text();
  assert(!guestHtml.includes("<form"));
  const signIn = new URL(guestHtml.match(/href="([^"]+)"/)[1].replaceAll("&#38;", "&"), "https://relay.test");
  assert.equal(signIn.pathname, "/signin-with-chatgpt");
  assert.equal(signIn.searchParams.get("return_to"), path);
  const screen = await externalBrowser.GET(
    ownerRequest("alice", path, undefined, { "oai-authenticated-user-email": "alice<&@test" }),
  );
  assert.equal(screen.status, 200);
  assert.equal(screen.headers.get("x-frame-options"), "DENY");
  assert.equal(screen.headers.get("referrer-policy"), "same-origin");
  const html = await screen.text();
  assert(html.includes("alice&#60;&#38;@test"));
  assert(html.includes("연결하고 ChatGPT로 돌아가기"));
  assert(!html.includes('name="code"'));
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM relay_records").get().n, 0, "GET never grants access");
  function form(owner, decision = "approve", extra = {}, headers = {}) {
    const fields = new URLSearchParams(flow);
    fields.set("decision", decision);
    for (const [k, v] of Object.entries(extra)) fields.set(k, v);
    return new Request("https://relay.test/connect/external", {
      method: "POST",
      headers: { "oai-authenticated-user-id": owner, Origin: "https://relay.test", ...headers },
      body: fields,
    });
  }
  assert.equal((await externalBrowser.POST(form("alice", "approve", {}, { Origin: "https://evil.test" }))).status, 403);
  assert.equal((await externalBrowser.POST(form("", "approve"))).status, 401);
  assert.equal(
    (await externalBrowser.POST(form("alice", "approve", { redirect_uri: "https://evil.test" }))).status,
    400,
  );
  assert.equal((await externalBrowser.POST(form("alice", "approve", { challenge: "bad" }))).status, 400);
  const denied = await externalBrowser.POST(form("alice", "deny"));
  assert.equal(denied.status, 303);
  assert.equal(new URL(denied.headers.get("location")).searchParams.get("error"), "access_denied");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM relay_records").get().n, 0);
  const approved = await externalBrowser.POST(form("alice"));
  assert.equal(approved.status, 303);
  const callback = new URL(approved.headers.get("location"));
  assert.equal(callback.origin, "https://public-mcp.test");
  assert.equal(callback.pathname, "/site/callback");
  assert.equal(callback.searchParams.get("state"), flow.get("state"));
  const code = callback.searchParams.get("code");
  assert.match(code, /^link_[a-f0-9]{64}$/);
  const exchange = (verifier) =>
    externalExchange.POST(
      new Request("https://relay.test/api/external-mcp/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, verifier }),
      }),
    );
  assert.equal((await exchange()).status, 401, "redirect proof requires its verifier");
  assert.equal((await exchange("w".repeat(43))).status, 401);
  const linked = await exchange(verifier);
  assert.equal(linked.status, 200, await linked.clone().text());
  assert.equal((await exchange(verifier)).status, 401, "proof is single use");
  const { token } = await linked.json();
  const links = new ExternalConnections(db, "https://public-mcp.test");
  assert.equal(
    (
      await links.authenticate(
        new Request("https://relay.test/api/external-mcp", { headers: { Authorization: `Bearer ${token}` } }),
      )
    ).owner,
    "alice",
  );
  assert.equal((await links.state("bob")).connectionCount, 0);
  await links.revoke("alice");
  const invalid = new URLSearchParams(flow);
  invalid.append("state", "other");
  assert.equal((await externalBrowser.GET(new Request(`https://relay.test/connect/external?${invalid}`))).status, 400);
});

test("Gather HTTP OAuth isolates TEST, binds host cookies, refuses reauth, pairs and erases synthetic accounts", async () => {
  const route = await import("../app/api/gather/[action]/route.ts");
  const db = database();
  globalThis.__relayTestEnv.DB = db;
  const originalFetch = globalThis.fetch,
    origin = "https://lens-test.example";
  let auth, expectedChallenge;
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith("https://gather-test.example/"), "TEST must never contact LIVE Gather");
    if (String(url).endsWith("/token")) {
      const challenge = Buffer.from(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(init.body.get("code_verifier"))),
      ).toString("base64url");
      assert.equal(challenge, expectedChallenge);
      assert.equal(init.body.get("redirect_uri"), origin + "/api/gather/callback");
      return Response.json({ access_token: "synthetic-a", refresh_token: "synthetic-r", expires_in: 3600 });
    }
    if (String(url).endsWith("revocation")) return new Response();
    const { params } = JSON.parse(init.body);
    return Response.json({
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              params.name === "agents.list"
                ? { agents: [{ agentId: "synthetic-dot", name: "Test Dot" }] }
                : { status: "answered", questionId: "q1", answer: "5" },
            ),
          },
        ],
      },
    });
  };
  const request = (action, method = "GET", body, cookie = "") =>
    new Request(origin + "/api/gather/" + action, {
      method,
      headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json", "cf-connecting-ip": "192.0.2.1" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const call = (action, method = "GET", body, cookie = "") =>
    route[method](request(action, method, body, cookie), { params: Promise.resolve({ action }) });
  try {
    let response = await call("client");
    assert.equal((await response.json()).client_id, origin + "/api/gather/client");
    response = await call("start", "POST", {});
    assert.equal(response.status, 303);
    const flow = response.headers.get("set-cookie");
    assert.match(flow, /^__Host-/);
    assert.match(flow, /Path=\//);
    assert.ok(!flow.includes("Domain="));
    auth = new URL(response.headers.get("location"));
    expectedChallenge = auth.searchParams.get("code_challenge");
    const state = auth.searchParams.get("state"),
      flowCookie = flow.split(";")[0];
    const callbackRequest = new Request(origin + "/api/gather/callback?code=synthetic&state=" + state, {
      headers: { Cookie: flowCookie },
    });
    response = await route.GET(callbackRequest, { params: Promise.resolve({ action: "callback" }) });
    assert.equal(response.status, 303);
    const session = response.headers.get("set-cookie").split(";")[0];
    assert.ok(session.startsWith("__Host-lens_gather_session="));
    assert.equal((await call("start", "POST", {}, session)).status, 409, "disconnect must precede switching accounts");
    response = await call("select", "POST", { agentId: "synthetic-dot" }, session);
    assert.equal(response.status, 200);
    const code = (await (await call("pairing", "POST", {}, session)).json()).code;
    const paired = await pair.POST(
      new Request(origin + "/api/device/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      }),
    );
    const token = (await paired.json()).token;
    response = await utterances.POST(
      deviceRequest(token, "/api/device/utterances", { id: randomUUID(), text: "2+3?" }),
    );
    assert.equal(response.status, 200);
    await Promise.all(globalThis.__relayBackground.splice(0));
    response = await call("erase", "POST", {}, session);
    assert.equal(response.status, 200);
    assert.equal(
      db.sqlite
        .prepare("SELECT count(*) AS n FROM relay_records WHERE kind IN ('utterance','message','gather-job')")
        .get().n,
      0,
    );
    const retainedId = randomUUID();
    await utterances.POST(
      deviceRequest(token, "/api/device/utterances", { id: retainedId, text: "retain across disconnect" }),
    );
    globalThis.__relayTestEnv.PAIRING_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    assert.equal((await call("start", "POST", {}, session)).status, 409);
    assert.equal(
      (await call("disconnect", "POST", {}, session)).status,
      409,
      "retention and confirmation are required",
    );
    response = await call("disconnect", "POST", { retention: "keep", confirm: "disconnect" }, session);
    assert.equal(response.status, 303);
    assert.match(response.headers.get("location"), /disconnected=unavailable/);
    assert.equal(
      db.sqlite.prepare("SELECT count(*) AS n FROM relay_records WHERE kind='utterance' AND id = ?").get(retainedId).n,
      1,
      "keep does not erase conversation",
    );
    // A valid replacement key can now complete a fresh synthetic authorization on the real routes.
    const restart = await call("start", "POST", {}),
      resumedAuth = new URL(restart.headers.get("location"));
    expectedChallenge = resumedAuth.searchParams.get("code_challenge");
    const resumed = await route.GET(
      new Request(origin + "/api/gather/callback?code=synthetic&state=" + resumedAuth.searchParams.get("state"), {
        headers: { Cookie: restart.headers.get("set-cookie").split(";")[0] },
      }),
      { params: Promise.resolve({ action: "callback" }) },
    );
    assert.equal(resumed.status, 303);
    const secondSession = resumed.headers.get("set-cookie").split(";")[0];
    assert.equal((await call("session", "GET", undefined, secondSession)).status, 200);
    await call("select", "POST", { agentId: "synthetic-dot" }, secondSession);
    const secondCode = (await (await call("pairing", "POST", {}, secondSession)).json()).code;
    const secondPair = await pair.POST(
      new Request(origin + "/api/device/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: secondCode }),
      }),
    );
    const secondToken = (await secondPair.json()).token,
      erasedId = randomUUID();
    await utterances.POST(
      deviceRequest(secondToken, "/api/device/utterances", { id: erasedId, text: "erase before disconnect" }),
    );
    assert.equal(
      (await call("disconnect", "POST", { retention: "erase", confirm: "disconnect" }, secondSession)).status,
      303,
    );
    assert.equal(
      db.sqlite.prepare("SELECT count(*) AS n FROM relay_records WHERE kind='utterance' AND id = ?").get(erasedId).n,
      0,
    );
    assert.equal(
      db.sqlite.prepare("SELECT count(*) AS n FROM relay_records WHERE kind='utterance' AND id = ?").get(retainedId).n,
      1,
      "another tenant's retained text stays intact",
    );
    assert.equal((await messages.GET(deviceRequest(token, "/api/device/messages"))).status, 401);
    // Consumed flow cannot be used again.
    response = await route.GET(callbackRequest, { params: Promise.resolve({ action: "callback" }) });
    assert.match(response.headers.get("location"), /error=/);
  } finally {
    globalThis.__relayTestEnv.PAIRING_KEY_ENCRYPTION_KEY = testPairingSecret;
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  }
});

test("erase-disconnect rejects concurrent new and admitted ingress, rolls back failures, and is retryable", async () => {
  const route = await import("../app/api/gather/[action]/route.ts"),
    { Gather, sessionOwner } = await import("../lib/gather.ts"),
    { D1Store } = await import("../lib/relay/store.ts"),
    { TestRelay } = await import("./helpers/relay.mjs"),
    { importPairingSecret } = await import("../lib/relay/core.ts");
  const db = database(),
    store = new D1Store(db),
    relay = new TestRelay(store),
    cookie = "e".repeat(64),
    owner = await sessionOwner(cookie),
    origin = "https://lens-test.example",
    fetchBefore = globalThis.fetch;
  globalThis.__relayTestEnv.DB = db;
  const g = new Gather(
    store,
    importPairingSecret(testPairingSecret),
    async () =>
      Response.json({
        result: { content: [{ type: "text", text: JSON.stringify({ agents: [{ agentId: "a", name: "A" }] }) }] },
      }),
    Date.now,
    "https://gather-test.example",
  );
  const close = () =>
    route.POST(
      new Request(origin + "/api/gather/disconnect", {
        method: "POST",
        headers: { Origin: origin, Cookie: "__Host-lens_gather_session=" + cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ retention: "erase", confirm: "disconnect" }),
      }),
      { params: Promise.resolve({ action: "disconnect" }) },
    );
  const seed = async () => {
    await g.connect(
      owner,
      { access_token: "synthetic", refresh_token: "synthetic-r", expires_in: 3600 },
      origin + "/api/gather/client",
    );
    await g.select(owner, "a");
    return (await relay.pair((await relay.pairing(owner)).code)).token;
  };
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/mcp")) {
      const name = JSON.parse(init.body).params.name;
      return Response.json({
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                name === "agents.list"
                  ? { agents: [{ agentId: "a", name: "A" }] }
                  : { status: "answered", questionId: "synthetic", answer: "synthetic answer" },
              ),
            },
          ],
        },
      });
    }
    return new Response();
  };
  try {
    let token = await seed();
    const originalBatch = db.batch.bind(db);
    let injected = false,
      lateStatus;
    db.batch = async (statements) => {
      const result = await originalBatch(statements);
      if (!injected) {
        injected = true;
        lateStatus = (
          await utterances.POST(
            deviceRequest(token, "/api/device/utterances", { id: randomUUID(), text: "gap plaintext" }),
          )
        ).status;
      }
      return result;
    };
    assert.equal((await close()).status, 303);
    db.batch = originalBatch;
    assert.ok(lateStatus >= 400);
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS n FROM relay_records WHERE value LIKE '%gap plaintext%'").get().n,
      0,
    );
    token = await seed();
    let release, reached;
    const gate = new Promise((r) => (release = r)),
      at = new Promise((r) => (reached = r)),
      prepare = db.prepare.bind(db);
    db.prepare = (sql) => {
      const statement = prepare(sql);
      return {
        ...statement,
        bind(...args) {
          const bound = statement.bind(...args);
          if (sql.startsWith("INSERT OR IGNORE INTO relay_records") && sql.includes("WHERE NOT EXISTS"))
            return {
              ...bound,
              async run() {
                reached();
                await gate;
                return bound.run();
              },
            };
          return bound;
        },
      };
    };
    const pending = utterances.POST(
      deviceRequest(token, "/api/device/utterances", { id: randomUUID(), text: "admitted plaintext" }),
    );
    await at;
    assert.equal((await close()).status, 303);
    release();
    await pending;
    db.prepare = prepare;
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS n FROM relay_records WHERE value LIKE '%admitted plaintext%'").get().n,
      0,
    );
    token = await seed();
    await relay.submit(await relay.authenticate(token), { id: randomUUID(), text: "retryable erasure" });
    db.sqlite.exec(
      "CREATE TRIGGER reject_erase BEFORE DELETE ON relay_records WHEN OLD.kind='utterance' BEGIN SELECT RAISE(ABORT,'synthetic erasure failure'); END;",
    );
    assert.equal((await close()).status, 500);
    assert.ok(await store.get(owner, "gather", "session"));
    assert.ok(await relay.authenticate(token));
    db.sqlite.exec("DROP TRIGGER reject_erase");
    assert.equal((await close()).status, 303);
    await assert.rejects(relay.authenticate(token));
    assert.equal(
      db.sqlite.prepare("SELECT COUNT(*) AS n FROM relay_records WHERE value LIKE '%retryable erasure%'").get().n,
      0,
    );
  } finally {
    globalThis.fetch = fetchBefore;
    db.sqlite.close();
  }
});

test("first active device poll returns terminal expiry for overdue jobs without waiting for background work", async () => {
  const { Gather } = await import("../lib/gather.ts"),
    { D1Store } = await import("../lib/relay/store.ts"),
    { TestRelay } = await import("./helpers/relay.mjs"),
    { importPairingSecret } = await import("../lib/relay/core.ts");
  const db = database(),
    store = new D1Store(db),
    relay = new TestRelay(store),
    g = new Gather(store, importPairingSecret(testPairingSecret), fetch, Date.now, "https://gather-test.example");
  globalThis.__relayTestEnv.DB = db;
  try {
    await g.connect(
      "gather:expired",
      { access_token: "synthetic", refresh_token: "synthetic", expires_in: 3600 },
      "lens",
    );
    const paired = await relay.pair((await relay.pairing("gather:expired")).code),
      d = await relay.authenticate(paired.token);
    for (let i = 0; i < 103; i++)
      await store.insert({
        owner: d.owner,
        kind: "gather-job",
        id: randomUUID(),
        value: JSON.stringify({ device: d.id, status: "waiting", until: Date.now() - 1000 + i, next: 0 }),
        expires_at: Date.now() + 86400000,
      });
    const response = await messages.GET(deviceRequest(paired.token, "/api/device/messages"));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).gather_status, "timeout");
    assert.equal(
      (await store.list(d.owner, "gather-job")).filter((row) => JSON.parse(row.value).status === "timeout").length,
      100,
      "expiry work is bounded per response",
    );
    await Promise.all(globalThis.__relayBackground.splice(0));
  } finally {
    db.sqlite.close();
  }
});

test("Gather configuration metadata and UI link use only the trusted deployment and fail closed otherwise", async () => {
  const route = await import("../app/api/gather/[action]/route.ts");
  const trusted = { ...globalThis.__relayTestEnv };
  const get = (host, action = "configuration") =>
    route.GET(new Request(host + "/api/gather/" + action), { params: Promise.resolve({ action }) });
  try {
    const response = await get("https://lens-test.example");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).app, "https://gather-test.example/app");
    assert.equal((await get("https://other.example")).status, 503);
    delete globalThis.__relayTestEnv.LENS_DEPLOYMENT_ORIGIN;
    delete globalThis.__relayTestEnv.GATHER_PROVIDER_ORIGIN;
    assert.equal((await get("https://lens-test.example", "client")).status, 503);
    assert.equal((await get("https://hey-dots-g2.keenranger.chatgpt.site", "client")).status, 200);
  } finally {
    Object.assign(globalThis.__relayTestEnv, trusted);
  }
});

test("configured TEST disconnect never revokes a copied foreign session but still revokes its own provider", async () => {
  const route = await import("../app/api/gather/[action]/route.ts"),
    { Gather, GATHER, sessionOwner } = await import("../lib/gather.ts"),
    { D1Store } = await import("../lib/relay/store.ts"),
    { TestRelay } = await import("./helpers/relay.mjs"),
    { importPairingSecret } = await import("../lib/relay/core.ts");
  const db = database(),
    store = new D1Store(db),
    relay = new TestRelay(store),
    cookie = "f".repeat(64),
    owner = await sessionOwner(cookie),
    origin = "https://lens-test.example",
    provider = "https://gather-test.example",
    previousFetch = globalThis.fetch,
    calls = [];
  globalThis.__relayTestEnv.DB = db;
  globalThis.fetch = async (url) => {
    calls.push(url);
    return new Response();
  };
  const seed = async (selectedProvider) => {
    const g = new Gather(store, importPairingSecret(testPairingSecret), fetch, Date.now, selectedProvider);
    await g.connect(owner, { access_token: "synthetic", refresh_token: "synthetic-r", expires_in: 3600 }, "lens");
    return relay.authenticate((await relay.pair((await relay.pairing(owner)).code)).token);
  };
  const disconnect = () =>
    route.POST(
      new Request(origin + "/api/gather/disconnect", {
        method: "POST",
        headers: { Origin: origin, Cookie: "__Host-lens_gather_session=" + cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ retention: "keep", confirm: "disconnect" }),
      }),
      { params: Promise.resolve({ action: "disconnect" }) },
    );
  try {
    await seed(GATHER);
    assert.equal((await store.list(owner, "device")).length, 1, "positive foreign device-row control");
    const result = await disconnect();
    assert.equal(result.status, 303);
    assert.match(result.headers.get("location"), /disconnected=unavailable/);
    assert.deepEqual(calls, [], "TEST must not contact the copied session's provider");
    assert.equal(await store.get(owner, "gather", "session"), null);
    assert.equal((await store.list(owner, "device")).length, 0);
    assert.equal((await store.list(owner, "pairing")).length, 0);
    await seed(provider);
    assert.equal((await store.list(owner, "device")).length, 1, "positive matching device-row control");
    const success = await disconnect();
    assert.equal(success.status, 303);
    assert.match(success.headers.get("location"), /disconnected=revoked/);
    assert.deepEqual(calls, [provider + "/token/revocation"]);
    assert.equal((await store.list(owner, "device")).length, 0);
  } finally {
    globalThis.fetch = previousFetch;
    db.sqlite.close();
  }
});
