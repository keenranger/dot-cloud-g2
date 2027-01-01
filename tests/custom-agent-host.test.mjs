import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { database } from "./helpers/d1.mjs";
import { D1Store } from "../lib/relay/store.ts";
import { hash } from "../lib/relay/core.ts";

// Only these synthetic stored credentials exist. This test never calls pairing or token issuance.
const nativeToken = `he_${"11".repeat(32)}`;
const lensToken = "12".repeat(32);
const otherToken = `he_${"22".repeat(32)}`;
const delegatedToken = `mcp_${"33".repeat(32)}`;
const callbackKey = Buffer.alloc(32, 9);
globalThis.__customAgentHostEnv = { EXTERNAL_MCP_ORIGIN: "https://dots-lens-public-mcp.kghnkl0103.workers.dev" };
globalThis.__customAgentHostBackground = [];
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") return { url: "custom-agent-host:cloudflare", shortCircuit: true };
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
    if (url === "custom-agent-host:cloudflare")
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export const env = globalThis.__customAgentHostEnv; export const waitUntil = (task) => globalThis.__customAgentHostBackground.push(task);",
      };
    return nextLoad(url, context);
  },
});
const models = await import("../app/v1/models/route.ts");
const chat = await import("../app/v1/chat/completions/route.ts");
const mcp = await import("../app/mcp/route.ts");
const externalMcp = await import("../app/api/external-mcp/route.ts");
const messages = await import("../app/api/device/messages/route.ts");
const utterances = await import("../app/api/device/utterances/route.ts");
const credentials = await import("../app/api/hey-even/route.ts");
const revokeAll = await import("../app/api/devices/revoke/route.ts");

function request(path, token, input, headers = {}) {
  return new Request(`https://relay.test${path}`, {
    method: input === undefined ? "GET" : "POST",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(input ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  });
}
function question(token = nativeToken, content = "synthetic native question", extra = {}) {
  return request(
    "/v1/chat/completions",
    token,
    {
      model: "openclaw",
      messages: [{ role: "user", content }],
      ...extra,
    },
    { "x-openclaw-agent-id": "main", "oai-authenticated-user-id": "spoofed-owner" },
  );
}
async function rpc(owner, method, params, external = false) {
  const req = request(
    external ? "/api/external-mcp" : "/mcp",
    external ? delegatedToken : undefined,
    { jsonrpc: "2.0", id: 1, method, params },
    { "oai-authenticated-user-id": owner },
  );
  const response = await (external ? externalMcp : mcp).POST(req);
  return { response, body: await response.json() };
}
async function fixture(t, onEvent = async () => {}) {
  const db = database();
  globalThis.__customAgentHostEnv.DB = db;
  globalThis.__customAgentHostBackground = [];
  const batch = db.batch.bind(db);
  let transactions = Promise.resolve();
  db.batch = (statements) => {
    const result = transactions.then(() => batch(statements));
    transactions = result.catch(() => {});
    return result;
  };
  const store = new D1Store(db);
  for (const [owner, id, token] of [
    ["alice", "native-a", nativeToken],
    ["alice", "lens-a", lensToken],
    ["bob", "native-b", otherToken],
  ]) {
    await store.insert({
      owner,
      kind: token.startsWith("he_") ? "hey-even-device" : "device",
      id: await hash(token),
      value: JSON.stringify({ id, createdAt: new Date().toISOString() }),
      expires_at: null,
    });
  }
  await store.insert({
    owner: "alice",
    kind: "external-mcp-token",
    id: await hash(delegatedToken),
    value: JSON.stringify({ audience: globalThis.__customAgentHostEnv.EXTERNAL_MCP_ORIGIN }),
    expires_at: Date.now() + 60_000,
  });
  const events = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const destination = new URL(url);
    assert.equal(destination.hostname, "connectors.api.openai.com");
    assert.equal(options.redirect, "manual");
    const headers = new Headers(options.headers);
    const expected = createHmac("sha256", callbackKey)
      .update(`${headers.get("webhook-id")}.${headers.get("webhook-timestamp")}.${options.body}`)
      .digest("base64");
    assert.equal(headers.get("webhook-signature"), `v1,${expected}`);
    const payload = JSON.parse(options.body);
    if (payload.type === "verification") return Response.json({ challenge: payload.challenge });
    events.push({ owner: destination.pathname.split("/").at(-1), payload });
    await onEvent(events.at(-1));
    return new Response(null, { status: 204 });
  };
  t.after(async () => {
    await new Promise(setImmediate);
    await Promise.all(globalThis.__customAgentHostBackground);
    globalThis.fetch = originalFetch;
    db.sqlite.close();
  });
  async function subscribe(owner = "alice", external = false) {
    const result = await rpc(
      owner,
      "events/subscribe",
      {
        name: "utterance.created",
        arguments: { session_id: "g2" },
        delivery: {
          mode: "webhook",
          url: `https://connectors.api.openai.com/fixture/${owner}`,
          secret: `whsec_${callbackKey.toString("base64")}`,
        },
      },
      external,
    );
    assert.equal(result.body.error, undefined);
  }
  return { db, store, events, subscribe };
}
async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail("Controlled webhook did not arrive");
}

test("host model discovery uses actual paired-device authentication without issuance or owner-header fallback", async (t) => {
  const f = await fixture(t);
  const result = await models.GET(request("/v1/models", nativeToken));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).data[0].id, "openclaw");
  assert.equal(f.events.length, 0);
  assert.equal(await f.store.count("alice", "device"), 1);
  for (const token of [undefined, "bad", delegatedToken, lensToken]) {
    assert.equal(
      (await models.GET(request("/v1/models", token, undefined, { "oai-authenticated-user-id": "alice" }))).status,
      401,
    );
    assert.equal((await chat.POST(question(token ?? "bad"))).status, 401);
  }
  const preflight = await chat.OPTIONS();
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-headers"), /x-openclaw-agent-id/i);
});

test("host chat reuses an existing native MCP subscription and signed transport without changing Lens routing", async (t) => {
  const f = await fixture(t, async ({ owner, payload }) => {
    const text = payload.data.text === "legacy Lens question" ? "legacy synthetic final" : "native synthetic final";
    const result = await rpc(owner, "tools/call", {
      name: "reply_to_g2",
      arguments: { utterance_id: payload.data.utterance_id, text },
    });
    assert.equal(result.body.result.isError, undefined);
  });
  await f.subscribe();
  const original = await f.store.get("alice", "subscription", "g2");
  const legacy = await utterances.POST(
    request("/api/device/utterances", lensToken, { id: randomUUID(), text: "legacy Lens question" }),
  );
  assert.equal(legacy.status, 200);
  const response = await chat.POST(question());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).choices[0].message.content, "native synthetic final");
  assert.deepEqual(await f.store.get("alice", "subscription", "g2"), original);
  const lens = await messages.GET(request("/api/device/messages", lensToken));
  assert.deepEqual(
    (await lens.json()).messages.map((message) => message.text),
    ["legacy synthetic final"],
  );
  assert.equal((await messages.GET(request("/api/device/messages", nativeToken))).status, 401);
  assert.equal((await chat.POST(question(lensToken))).status, 401);
  const unchangedLens = await messages.GET(request("/api/device/messages", lensToken));
  assert.deepEqual(
    (await unchangedLens.json()).messages.map((message) => message.text),
    ["legacy synthetic final"],
  );
  assert(f.events.every(({ owner, payload }) => owner === "alice" && payload.data.session_id === "g2"));
});

test("existing external delegated MCP route also returns a final reply through the host SSE contract", async (t) => {
  const f = await fixture(t, async ({ payload }) => {
    const result = await rpc(
      "spoofed-header-owner",
      "tools/call",
      {
        name: "reply_to_g2",
        arguments: { utterance_id: payload.data.utterance_id, text: "delegated synthetic final" },
      },
      true,
    );
    assert.equal(result.body.result.isError, undefined);
  });
  await f.subscribe("alice", true);
  const response = await chat.POST(question(nativeToken, "synthetic delegated request", { stream: true }));
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /delegated synthetic final/);
  assert.match(text, /data: \[DONE\]/);
  assert.equal(f.events[0].owner, "alice");
});

test("host account ownership and one shared Dot-session admission survive reverse-order replies", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  await f.subscribe("bob");
  const alice = chat.POST(question());
  const bob = chat.POST(question(otherToken, "bob synthetic question"));
  await until(() => f.events.length === 2);
  const anotherDevice = `he_${"44".repeat(32)}`;
  await f.store.insert({
    owner: "alice",
    kind: "hey-even-device",
    id: await hash(anotherDevice),
    value: JSON.stringify({ id: "different-native-device", createdAt: new Date().toISOString() }),
    expires_at: null,
  });
  assert.equal((await chat.POST(question(anotherDevice, "different device"))).status, 409);
  assert.equal((await chat.POST(question(lensToken, "overlapping same-owner request"))).status, 401);
  const a = f.events.find(({ owner }) => owner === "alice").payload.data.utterance_id;
  const b = f.events.find(({ owner }) => owner === "bob").payload.data.utterance_id;
  assert.equal(
    (await rpc("bob", "tools/call", { name: "reply_to_g2", arguments: { utterance_id: a, text: "foreign" } })).body
      .result.isError,
    true,
  );
  await rpc("bob", "tools/call", { name: "reply_to_g2", arguments: { utterance_id: b, text: "bob synthetic answer" } });
  await rpc("alice", "tools/call", {
    name: "reply_to_g2",
    arguments: { utterance_id: a, text: "alice synthetic answer" },
  });
  assert.equal((await (await alice).json()).choices[0].message.content, "alice synthetic answer");
  assert.equal((await (await bob).json()).choices[0].message.content, "bob synthetic answer");
});

test("absent or revoked existing connections fail closed and a device cannot write a Dot answer", async (t) => {
  const f = await fixture(t);
  assert.equal((await chat.POST(question())).status, 503);
  assert.equal(
    (await mcp.POST(request("/mcp", nativeToken, { jsonrpc: "2.0", id: 1, method: "tools/list" }))).status,
    401,
  );
  assert.equal(
    (await externalMcp.POST(request("/api/external-mcp", nativeToken, { jsonrpc: "2.0", id: 1, method: "tools/list" })))
      .status,
    401,
  );
  await f.subscribe("alice", true);
  await f.store.remove("alice", "external-mcp-token", await hash(delegatedToken));
  assert.equal((await chat.POST(question())).status, 503);
  await f.store.remove("alice", "hey-even-device", await hash(nativeToken));
  assert.equal((await models.GET(request("/v1/models", nativeToken))).status, 401);
  assert.equal(f.events.length, 0);
});

test("aborted host cleanup cannot block admission, erase earlier answers or leak native replies to Lens", async (t) => {
  const f = await fixture(t, async ({ owner, payload }) => {
    if (["legacy", "kept"].includes(payload.data.text))
      await rpc(owner, "tools/call", {
        name: "reply_to_g2",
        arguments: { utterance_id: payload.data.utterance_id, text: `${payload.data.text} synthetic answer` },
      });
  });
  await f.subscribe();
  await utterances.POST(request("/api/device/utterances", lensToken, { id: randomUUID(), text: "legacy" }));
  const kept = await chat.POST(question(nativeToken, "kept"));
  assert.equal(kept.status, 200);
  const keptId = f.events.at(-1).payload.data.utterance_id;
  const controller = new AbortController();
  const pending = chat.POST(new Request(question(nativeToken, "cancelled"), { signal: controller.signal }));
  await until(() => f.events.length === 3);
  const oldId = f.events.at(-1).payload.data.utterance_id;
  const gate = Promise.withResolvers();
  const prepare = f.db.prepare.bind(f.db);
  let removalFinished = false;
  f.db.prepare = (sql) => {
    const statement = prepare(sql);
    return {
      bind(...args) {
        const bound = statement.bind(...args);
        if (
          sql.startsWith("INSERT OR IGNORE INTO relay_records") &&
          args[1] === "erased-utterance" &&
          args[2] === oldId
        )
          return {
            ...bound,
            run: async () => {
              throw new Error("synthetic tombstone rejection");
            },
          };
        if (sql === "DELETE FROM relay_records WHERE owner = ? AND kind = ? AND id = ?" && args[2] === oldId)
          return {
            ...bound,
            run: async () => {
              await gate.promise;
              const result = await bound.run();
              removalFinished = true;
              return result;
            },
          };
        return bound;
      },
    };
  };
  let guard;
  try {
    controller.abort();
    const aborted = await Promise.race([
      pending,
      new Promise((_, reject) => {
        guard = setTimeout(() => reject(new Error("Host cancellation was blocked by cleanup")), 200);
      }),
    ]);
    assert.equal(aborted.status, 499);
    clearTimeout(guard);
    const next = chat.POST(question(nativeToken, "next"));
    await until(() => f.events.length === 4);
    await rpc("alice", "tools/call", {
      name: "reply_to_g2",
      arguments: { utterance_id: oldId, text: "old retained answer" },
    });
    gate.resolve();
    await until(() => removalFinished);
    assert.equal((await chat.POST(question(nativeToken, "", { messages: [] }))).status, 400);
    const nextId = f.events.at(-1).payload.data.utterance_id;
    await rpc("alice", "tools/call", {
      name: "reply_to_g2",
      arguments: { utterance_id: nextId, text: "new synthetic final" },
    });
    assert.equal((await (await next).json()).choices[0].message.content, "new synthetic final");
    assert.equal(
      (
        await rpc("alice", "tools/call", {
          name: "reply_to_g2",
          arguments: { utterance_id: keptId, text: "kept synthetic answer" },
        })
      ).body.result.isError,
      undefined,
    );
    const lens = await messages.GET(request("/api/device/messages", lensToken));
    assert.deepEqual(
      (await lens.json()).messages.map((message) => message.text),
      ["legacy synthetic answer"],
    );
  } finally {
    clearTimeout(guard);
    gate.resolve();
    await pending;
  }
});

test("owner issuance reveals only once, is scoped and revocable, and grants no Lens or MCP access", async (t) => {
  const f = await fixture(t);
  const owner = { "oai-authenticated-user-id": "alice", Origin: "https://relay.test" };
  assert.equal(
    (await credentials.POST(request("/api/hey-even", undefined, {}, { Origin: "https://relay.test" }))).status,
    401,
  );
  assert.equal(
    (await credentials.POST(request("/api/hey-even", undefined, {}, { ...owner, Origin: "https://foreign.test" })))
      .status,
    403,
  );
  const response = await credentials.POST(request("/api/hey-even", undefined, {}, owner));
  assert.equal(response.headers.get("cache-control"), "no-store");
  const issued = await response.json();
  assert.match(issued.token, /^he_[a-f0-9]{64}$/);
  const state = await credentials.GET(request("/api/hey-even", undefined, undefined, owner));
  const text = await state.text();
  assert(!text.includes(issued.token));
  assert(!JSON.stringify(await f.store.list("alice", "hey-even-device")).includes(issued.token));
  assert.equal((await models.GET(request("/v1/models", issued.token))).status, 200);
  assert.equal((await messages.GET(request("/api/device/messages", issued.token))).status, 401);
  assert.equal(
    (await utterances.POST(request("/api/device/utterances", issued.token, { id: randomUUID(), text: "forbidden" })))
      .status,
    401,
  );
  assert.equal(
    (await mcp.POST(request("/mcp", issued.token, { jsonrpc: "2.0", id: 1, method: "tools/list" }))).status,
    401,
  );
  await f.subscribe();
  const waiting = chat.POST(question(issued.token, "revoked pending question"));
  await until(() => f.events.length === 1);
  await credentials.DELETE(
    request("/api/hey-even", undefined, { id: issued.id }, { ...owner, "oai-authenticated-user-id": "bob" }),
  );
  assert.equal((await models.GET(request("/v1/models", issued.token))).status, 200);
  await credentials.DELETE(request("/api/hey-even", undefined, { id: issued.id }, owner));
  assert.equal((await models.GET(request("/v1/models", issued.token))).status, 401);
  let guard;
  try {
    const result = await Promise.race([
      waiting,
      new Promise((_, reject) => {
        guard = setTimeout(() => reject(new Error("Revoked wait did not stop")), 200);
      }),
    ]);
    assert.equal(result.status, 499);
  } finally {
    clearTimeout(guard);
  }
});

for (const all of [false, true])
  for (const delayedLookup of [1, 2])
    test(`revocation ${all ? "all" : "one"} fences a delayed authentication snapshot ${delayedLookup} before admission`, async (t) => {
      const f = await fixture(t);
      await f.subscribe();
      const owner = { "oai-authenticated-user-id": "alice", Origin: "https://relay.test" };
      const issued = await (await credentials.POST(request("/api/hey-even", undefined, {}, owner))).json();
      const gate = Promise.withResolvers();
      const prepare = f.db.prepare.bind(f.db);
      let lookups = 0;
      let entered = false;
      f.db.prepare = (sql) => {
        const statement = prepare(sql);
        return {
          bind(...args) {
            const bound = statement.bind(...args);
            if (sql === "SELECT * FROM relay_records WHERE kind = ? AND id = ?")
              return {
                ...bound,
                first: async () => {
                  const row = await bound.first();
                  if (++lookups === delayedLookup) {
                    entered = true;
                    await gate.promise;
                  }
                  return row;
                },
              };
            return bound;
          },
        };
      };
      const pending = chat.POST(question(issued.token, "delayed snapshot"));
      try {
        await until(() => entered);
        assert.equal(
          (
            await (all
              ? revokeAll.POST(request("/api/devices/revoke", undefined, { all: true }, owner))
              : credentials.DELETE(request("/api/hey-even", undefined, { id: issued.id }, owner)))
          ).status,
          200,
        );
        gate.resolve();
        const response = await pending;
        assert([401, 499].includes(response.status));
        assert.equal(f.events.length, 0);
        assert.equal((await models.GET(request("/v1/models", issued.token))).status, 401);
      } finally {
        gate.resolve();
        await pending;
      }
    });

test("all glasses disconnect revokes owner Hey Even and Lens credentials but preserves another account", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const waiting = chat.POST(question(nativeToken, "global pending"));
  await until(() => f.events.length === 1);
  const response = await revokeAll.POST(
    request(
      "/api/devices/revoke",
      undefined,
      { all: true },
      { "oai-authenticated-user-id": "alice", Origin: "https://relay.test" },
    ),
  );
  assert.equal(response.status, 200);
  assert.equal((await models.GET(request("/v1/models", nativeToken))).status, 401);
  assert.equal((await chat.POST(question(nativeToken))).status, 401);
  assert.equal((await messages.GET(request("/api/device/messages", lensToken))).status, 401);
  assert.equal((await models.GET(request("/v1/models", otherToken))).status, 200);
  assert.equal((await waiting).status, 499);
  const owner = { "oai-authenticated-user-id": "alice", Origin: "https://relay.test" };
  const fresh = await (await credentials.POST(request("/api/hey-even", undefined, {}, owner))).json();
  const recovery = chat.POST(question(fresh.token, "recovered"));
  await until(() => f.events.length === 2);
  await rpc("alice", "tools/call", {
    name: "reply_to_g2",
    arguments: { utterance_id: f.events[1].payload.data.utterance_id, text: "recovery answer" },
  });
  assert.equal((await recovery).status, 200);
});

test("unknown old credential validity cannot evict a valid device wait", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const waiting = chat.POST(question(nativeToken, "protected old wait"));
  await until(() => f.events.length === 1);
  const owner = { "oai-authenticated-user-id": "alice", Origin: "https://relay.test" };
  const fresh = await (await credentials.POST(request("/api/hey-even", undefined, {}, owner))).json();
  const prepare = f.db.prepare.bind(f.db);
  f.db.prepare = (sql) => {
    if (sql.startsWith("SELECT id FROM relay_records WHERE owner = ? AND kind = ? AND json_extract"))
      throw new Error("synthetic validity unavailable");
    return prepare(sql);
  };
  try {
    const rejected = await chat.POST(question(fresh.token, "cannot evict"));
    assert.equal(rejected.status, 500);
    assert(!(await rejected.text()).includes("synthetic validity"));
    assert.equal(f.events.length, 1);
  } finally {
    f.db.prepare = prepare;
  }
  await rpc("alice", "tools/call", {
    name: "reply_to_g2",
    arguments: { utterance_id: f.events[0].payload.data.utterance_id, text: "protected final" },
  });
  assert.equal((await (await waiting).json()).choices[0].message.content, "protected final");
});
