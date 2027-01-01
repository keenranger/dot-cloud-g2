import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import "./helpers/ts-resolve.mjs";
import { database } from "./helpers/d1.mjs";
import { D1Store } from "../lib/relay/store.ts";
import { Relay } from "../lib/relay/core.ts";
const { CustomAgentAdapter } = await import("../lib/custom-agent/adapter.ts");

// These strings are disposable fixture credentials, never issued for any account.
const connections = {
  a: { owner: "fixture-owner", deviceId: "fixture-phone-a", connectionId: "connection-a" },
  b: { owner: "fixture-owner", deviceId: "fixture-phone-b", connectionId: "connection-b" },
};
const subscription = {
  name: "utterance.created",
  arguments: { session_id: "g2" },
  delivery: {
    mode: "webhook",
    url: "https://connectors.api.openai.com/webhooks/synthetic-only",
    secret: `whsec_${Buffer.alloc(32, 9).toString("base64")}`,
  },
};
function request(path, token = "even-a", body, signal) {
  return new Request(`http://127.0.0.1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
  });
}
function chat(token = "even-a", text = "합성 질문", extra = {}, signal) {
  const req = request(
    "/v1/chat/completions",
    token,
    {
      model: "openclaw",
      messages: [{ role: "user", content: text }],
      ...extra,
    },
    signal,
  );
  req.headers.set("x-openclaw-agent-id", "main");
  return req;
}
async function fixture(t, onEvent = async () => {}, timeoutMs = 1000) {
  const db = database();
  const background = [];
  t.after(async () => {
    await new Promise(setImmediate);
    await Promise.all(background);
    db.sqlite.close();
  });
  // The single SQLite connection cannot BEGIN concurrent transactions; D1 serializes batches.
  const batch = db.batch.bind(db);
  let transactions = Promise.resolve();
  db.batch = (statements) => {
    const result = transactions.then(() => batch(statements));
    transactions = result.catch(() => {});
    return result;
  };
  const store = new D1Store(db);
  const events = [];
  const relay = new Relay(store, async (_destination, _id, payload) => {
    if (payload.type === "verification") return { status: 200, body: JSON.stringify({ challenge: payload.challenge }) };
    events.push(payload);
    await onEvent(payload, rpc);
    return { status: 202, body: "" };
  });
  const adapter = new CustomAgentAdapter({
    store,
    relay,
    timeoutMs,
    pollMs: 2,
    waitUntil: (task) => background.push(task),
    authenticate: async (token, audience) => {
      if (token === `${audience}-a`) return connections.a;
      if (token === `${audience}-b`) return connections.b;
      return null;
    },
  });
  async function rpc(token, method, params) {
    const response = await adapter.handle(request("/mcp", token, { jsonrpc: "2.0", id: 1, method, params }));
    return { response, body: await response.json() };
  }
  async function reply(token, id, text) {
    return rpc(token, "tools/call", { name: "reply_to_g2", arguments: { utterance_id: id, text } });
  }
  async function subscribe(token = "dot-a") {
    const result = await rpc(token, "events/subscribe", subscription);
    assert.equal(result.body.error, undefined);
  }
  return { adapter, relay, store, events, rpc, reply, subscribe };
}
async function until(predicate) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail("Synthetic event did not arrive");
}
async function bounded(promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Request did not settle within 200 ms")), 200);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

test("both Even routes require their audience token; model discovery never submits a question", async (t) => {
  const { adapter, events } = await fixture(t);
  for (const token of ["wrong", "dot-a", "existing-companion-token"]) {
    assert.equal((await adapter.handle(request("/v1/models", token))).status, 401);
    assert.equal((await adapter.handle(chat(token))).status, 401);
  }
  assert.equal((await adapter.handle(new Request("http://127.0.0.1/v1/models"))).status, 401);
  const response = await adapter.handle(request("/v1/models"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { object: "list", data: [{ id: "openclaw", object: "model" }] });
  assert.equal(events.length, 0);
});

test("missing Dot subscription fails closed, and the device cannot forge a Dot reply", async (t) => {
  const { adapter, rpc } = await fixture(t);
  const response = await adapter.handle(chat());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).choices, undefined);
  assert.equal((await rpc("even-a", "tools/list", {})).response.status, 401);
});

test("official current-message request returns only the final MCP tool text, including immediate replies", async (t) => {
  const f = await fixture(t, async (event, rpc) => {
    await rpc("dot-a", "tools/call", {
      name: "acknowledge_g2_utterance",
      arguments: { utterance_id: event.data.utterance_id, text: "합성 중간 안내" },
    });
    await rpc("dot-a", "tools/call", {
      name: "reply_to_g2",
      arguments: { utterance_id: event.data.utterance_id, text: "합성 최종 응답" },
    });
  });
  await f.subscribe();
  const response = await f.adapter.handle(chat());
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/json/);
  assert.equal((await response.json()).choices[0].message.content, "합성 최종 응답");
  assert.equal(f.events[0].data.text, "합성 질문");
  const firstSession = f.events[0].data.session_id;
  assert.equal((await f.adapter.handle(chat("even-a", "다음 합성 질문"))).status, 200);
  assert.equal(f.events[1].data.session_id, firstSession);
});

test("connections sharing one owner have separate subscriptions and reverse-order final replies", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  await f.subscribe("dot-b");
  const a = f.adapter.handle(chat("even-a", "question-a"));
  const b = f.adapter.handle(chat("even-b", "question-b"));
  await until(() => f.events.length === 2);
  const idA = f.events.find((event) => event.data.text === "question-a").data.utterance_id;
  const idB = f.events.find((event) => event.data.text === "question-b").data.utterance_id;
  assert.equal((await f.reply("dot-a", idB, "foreign response")).body.result.isError, true);
  await f.reply("dot-b", idB, "synthetic-b");
  await f.reply("dot-a", idA, "synthetic-a");
  assert.equal((await (await a).json()).choices[0].message.content, "synthetic-a");
  assert.equal((await (await b).json()).choices[0].message.content, "synthetic-b");
});

test("one connection rejects overlapping turns; timeout removes pending work and fences late replies", async (t) => {
  const f = await fixture(t, undefined, 80);
  await f.subscribe();
  const pending = f.adapter.handle(chat());
  await until(() => f.events.length === 1);
  assert.equal((await f.adapter.handle(chat("even-a", "", { messages: [] }))).status, 400);
  assert.equal((await pending).status, 504);
  const expiredId = f.events[0].data.utterance_id;
  const next = f.adapter.handle(chat("even-a", "second"));
  await until(() => f.events.length === 2);
  assert.equal((await f.reply("dot-a", expiredId, "late synthetic text")).body.result.isError, true);
  const page = await f.rpc("dot-a", "tools/call", { name: "get_pending_utterances", arguments: {} });
  const utterances = JSON.parse(page.body.result.content[0].text).utterances;
  assert.deepEqual(
    utterances.map((u) => u.utterance_id),
    [f.events[1].data.utterance_id],
  );
  await f.reply("dot-a", f.events[1].data.utterance_id, "second synthetic answer");
  assert.equal((await (await next).json()).choices[0].message.content, "second synthetic answer");
});

test("request cancellation fences a still-running webhook and releases the connection", async (t) => {
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  const f = await fixture(t, () => blocked);
  await f.subscribe();
  const controller = new AbortController();
  const pending = f.adapter.handle(chat("even-a", "cancel me", {}, controller.signal));
  await until(() => f.events.length === 1);
  controller.abort();
  assert.equal((await pending).status, 499);
  assert.equal((await f.reply("dot-a", f.events[0].data.utterance_id, "late")).body.result.isError, true);
  release();
});

test("SSE contains a real final tool reply once, then finish and DONE; it does not simulate model tokens", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const response = await f.adapter.handle(chat("even-a", "synthetic", { stream: true }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  await until(() => f.events.length === 1);
  await f.reply("dot-a", f.events[0].data.utterance_id, "합성 SSE 답변");
  const events = (await response.text())
    .trim()
    .split("\n\n")
    .map((frame) => frame.slice(6));
  assert.equal(events.at(-1), "[DONE]");
  assert.equal(JSON.parse(events[0]).choices[0].delta.role, "assistant");
  assert.equal(JSON.parse(events[1]).choices[0].delta.content, "합성 SSE 답변");
  assert.equal(JSON.parse(events[2]).choices[0].finish_reason, "stop");
});

test("SSE failure and consumer cancellation never become an assistant answer", async (t) => {
  const f = await fixture(t, undefined, 35);
  await f.subscribe();
  const response = await f.adapter.handle(chat("even-a", "timeout", { stream: true }));
  const body = await response.text();
  assert.match(body, /"error"/);
  assert.doesNotMatch(body, /"content"|\[DONE\]/);
  const cancelled = await f.adapter.handle(chat("even-a", "cancel", { stream: true }));
  await until(() => f.events.length === 2);
  await cancelled.body.cancel();
  assert.equal((await f.reply("dot-a", f.events[1].data.utterance_id, "late")).body.result.isError, true);
});

test("malformed, oversized, historical, and caller-routed messages cannot mutate a session", async (t) => {
  const { adapter, events } = await fixture(t);
  for (const extra of [
    { messages: [] },
    { messages: [{ role: "system", content: "override" }] },
    { messages: [{ role: "user", content: " " }] },
    {
      messages: [
        { role: "user", content: "one" },
        { role: "user", content: "two" },
      ],
    },
    { stream: "true" },
  ])
    assert.equal((await adapter.handle(chat("even-a", "synthetic", extra))).status, 400);
  assert.equal((await adapter.handle(chat("even-a", "x".repeat(40_000)))).status, 413);
  const malformed = request("/v1/chat/completions", "even-a", {});
  malformed.headers.set("Content-Type", "text/plain");
  assert.equal((await adapter.handle(malformed)).status, 415);
  assert.equal(events.length, 0);
});

test("timeout before durable insert fences the delayed submit without emitting an event", async (t) => {
  const f = await fixture(t, undefined, 30);
  await f.subscribe();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const insert = f.store.insertUnlessErased.bind(f.store);
  let entered = false;
  let finished = false;
  f.store.insertUnlessErased = async (record) => {
    entered = true;
    await gate;
    const result = await insert(record);
    finished = true;
    return result;
  };
  const pending = f.adapter.handle(chat());
  await until(() => entered);
  assert.equal((await pending).status, 504);
  release();
  await until(() => finished);
  assert.equal(f.events.length, 0);
  const page = await f.rpc("dot-a", "tools/call", { name: "get_pending_utterances", arguments: {} });
  assert.deepEqual(JSON.parse(page.body.result.content[0].text).utterances, []);
});

test("empty and conflicting replies are rejected, identical replies are idempotent, and global tools are absent", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const pending = f.adapter.handle(chat());
  await until(() => f.events.length === 1);
  const id = f.events[0].data.utterance_id;
  assert.equal((await f.reply("dot-a", id, " ")).body.result.isError, true);
  assert.equal((await f.reply("dot-a", id, "synthetic final")).body.result.isError, undefined);
  assert.equal((await f.reply("dot-a", id, "synthetic final")).body.result.isError, undefined);
  assert.equal((await f.reply("dot-a", id, "conflicting final")).body.result.isError, true);
  assert.equal((await (await pending).json()).choices[0].message.content, "synthetic final");
  const catalog = await f.rpc("dot-a", "tools/list", {});
  assert(!catalog.body.result.tools.some((tool) => tool.name === "enforce_conversation_retention"));
  assert((await f.rpc("dot-a", "tools/call", { name: "enforce_conversation_retention", arguments: {} })).body.error);
});

test("failed callback delivery produces an error instead of synthetic assistant content", async (t) => {
  const f = await fixture(t, async () => {
    throw new Error("synthetic provider failure with private details");
  });
  await f.subscribe();
  const response = await f.adapter.handle(chat());
  assert.equal(response.status, 502);
  const body = await response.text();
  assert.doesNotMatch(body, /choices|private details/);
  assert.equal((await f.reply("dot-a", f.events[0].data.utterance_id, "late")).body.result.isError, true);
});

test("existing companion subscription and device polling coexist without receiving Custom Agent replies", async (t) => {
  const f = await fixture(t, async (event, rpc) => {
    if (event.data.text === "legacy question") {
      await f.relay.reply("fixture-owner", { utterance_id: event.data.utterance_id, text: "legacy synthetic reply" });
    } else {
      await rpc("dot-a", "tools/call", {
        name: "reply_to_g2",
        arguments: { utterance_id: event.data.utterance_id, text: "custom synthetic reply" },
      });
    }
  });
  await f.relay.subscribe("fixture-owner", subscription);
  const original = await f.store.get("fixture-owner", "subscription", "g2");
  await f.subscribe();
  assert.deepEqual(await f.store.get("fixture-owner", "subscription", "g2"), original);
  const companion = { owner: "fixture-owner", id: "legacy-device" };
  await f.relay.submit(companion, { id: randomUUID(), text: "legacy question" });
  const response = await f.adapter.handle(chat());
  assert.equal((await response.json()).choices[0].message.content, "custom synthetic reply");
  assert.deepEqual(
    (await f.relay.poll(companion)).messages.map((message) => message.text),
    ["legacy synthetic reply"],
  );
});

test("the total deadline includes stalled status and its late completion cannot release a newer turn", async (t) => {
  const f = await fixture(t, undefined, 25);
  await f.subscribe();
  const gate = Promise.withResolvers();
  const status = f.relay.status.bind(f.relay);
  let entered = false;
  f.relay.status = () => {
    entered = true;
    return gate.promise;
  };
  const first = f.adapter.handle(chat());
  try {
    await until(() => entered);
    assert.equal((await bounded(first)).status, 504);
    f.relay.status = status;
    const next = f.adapter.handle(chat("even-a", "new question"));
    await until(() => f.events.length === 1);
    gate.resolve({ subscribed: true });
    await new Promise(setImmediate);
    assert.equal(f.events.length, 1);
    assert.equal((await f.adapter.handle(chat("even-a", "", { messages: [] }))).status, 400);
    await f.reply("dot-a", f.events[0].data.utterance_id, "new synthetic answer");
    assert.equal((await (await bounded(next)).json()).choices[0].message.content, "new synthetic answer");
  } finally {
    f.relay.status = status;
    gate.resolve({ subscribed: true });
    await first;
  }
});

test("abort during status returns 499 before SSE headers and consumes a late status rejection", async (t) => {
  const f = await fixture(t, undefined, 1000);
  await f.subscribe();
  const gate = Promise.withResolvers();
  const status = f.relay.status.bind(f.relay);
  let entered = false;
  f.relay.status = () => {
    entered = true;
    return gate.promise;
  };
  const controller = new AbortController();
  const first = f.adapter.handle(chat("even-a", "abort status", { stream: true }, controller.signal));
  try {
    await until(() => entered);
    controller.abort();
    assert.equal((await bounded(first)).status, 499);
    f.relay.status = status;
    const next = f.adapter.handle(chat());
    await until(() => f.events.length === 1);
    gate.reject(new Error("late synthetic status rejection"));
    await f.reply("dot-a", f.events[0].data.utterance_id, "next synthetic final");
    assert.equal((await (await bounded(next)).json()).choices[0].message.content, "next synthetic final");
  } finally {
    f.relay.status = status;
    gate.reject(new Error("synthetic status rejection"));
    await first;
  }
});

for (const stage of ["insert", "remove"]) {
  test(`stalled cleanup ${stage} cannot delay JSON 504 or delete the next completed reply`, async (t) => {
    const f = await fixture(t, undefined, 25);
    await f.subscribe();
    const gate = Promise.withResolvers();
    const original = f.store[stage].bind(f.store);
    let oldId;
    let entered = false;
    let finished = false;
    f.store[stage] = async (...args) => {
      const id = stage === "insert" ? args[0].id : args[2];
      if (id === oldId) {
        entered = true;
        await gate.promise;
        const result = await original(...args);
        finished = true;
        return result;
      }
      return original(...args);
    };
    const first = f.adapter.handle(chat());
    try {
      await until(() => f.events.length === 1);
      oldId = f.events[0].data.utterance_id;
      assert.equal((await bounded(first)).status, 504);
      await until(() => entered);
      const next = f.adapter.handle(chat("even-a", "new turn"));
      await until(() => f.events.length === 2);
      await f.reply("dot-a", oldId, "old synthetic reply");
      const nextId = f.events[1].data.utterance_id;
      await f.reply("dot-a", nextId, "new synthetic final");
      assert.equal((await (await bounded(next)).json()).choices[0].message.content, "new synthetic final");
      gate.resolve();
      await until(() => finished);
      const duplicate = await f.reply("dot-a", nextId, "new synthetic final");
      assert.equal(duplicate.body.result.isError, undefined);
    } finally {
      gate.resolve();
      await first;
      await new Promise(setImmediate);
    }
  });
}

test("rejected tombstone and removal preserve cancellation 499 and exact-response matching", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const insert = f.store.insert.bind(f.store);
  const remove = f.store.remove.bind(f.store);
  let oldId;
  f.store.insert = async (record) => {
    if (record.kind === "erased-utterance" && record.id === oldId) throw new Error("synthetic cleanup write rejected");
    return insert(record);
  };
  f.store.remove = async (...args) => {
    if (args[2] === oldId) throw new Error("synthetic cleanup delete rejected");
    return remove(...args);
  };
  const controller = new AbortController();
  const first = f.adapter.handle(chat("even-a", "cancelled", {}, controller.signal));
  await until(() => f.events.length === 1);
  oldId = f.events[0].data.utterance_id;
  controller.abort();
  assert.equal((await bounded(first)).status, 499);
  const next = f.adapter.handle(chat());
  await until(() => f.events.length === 2);
  // Durable cleanup can fail; that old ID still must never complete a different waiting request.
  await f.reply("dot-a", oldId, "old retained synthetic answer");
  await f.reply("dot-a", f.events[1].data.utterance_id, "next synthetic answer");
  assert.equal((await (await bounded(next)).json()).choices[0].message.content, "next synthetic answer");
});

test("SSE deadline and consumer cancellation settle while cleanup remains blocked", async (t) => {
  const f = await fixture(t, undefined, 25);
  await f.subscribe();
  const gate = Promise.withResolvers();
  const insert = f.store.insert.bind(f.store);
  f.store.insert = async (record) => {
    if (record.kind === "erased-utterance") await gate.promise;
    return insert(record);
  };
  const first = await f.adapter.handle(chat("even-a", "SSE timeout", { stream: true }));
  const reading = first.text();
  try {
    const text = await bounded(reading);
    assert.match(text, /"code":504/);
    assert.doesNotMatch(text, /"content"|\[DONE\]/);
    const next = await f.adapter.handle(chat("even-a", "SSE cancel", { stream: true }));
    assert.equal(next.status, 200);
    await until(() => f.events.length === 2);
    await bounded(next.body.cancel());
    const last = f.adapter.handle(chat());
    await until(() => f.events.length === 3);
    await f.reply("dot-a", f.events[2].data.utterance_id, "last synthetic answer");
    assert.equal((await (await bounded(last)).json()).choices[0].message.content, "last synthetic answer");
  } finally {
    gate.resolve();
    await reading;
    await new Promise(setImmediate);
  }
});

test("the total deadline also bounds authentication and a body stream with stalled cancellation", async (t) => {
  const f = await fixture(t);
  const auth = Promise.withResolvers();
  const adapter = new CustomAgentAdapter({
    store: f.store,
    relay: f.relay,
    timeoutMs: 25,
    authenticate: () => auth.promise,
  });
  const first = adapter.handle(chat());
  try {
    assert.equal((await bounded(first)).status, 504);
  } finally {
    auth.resolve(connections.a);
    await first;
  }
  const cancel = Promise.withResolvers();
  const reader = new CustomAgentAdapter({
    store: f.store,
    relay: f.relay,
    timeoutMs: 25,
    authenticate: async () => connections.a,
  });
  let source;
  const body = new ReadableStream({
    start: (controller) => {
      source = controller;
    },
    cancel: () => cancel.promise,
  });
  const second = reader.handle(
    new Request("http://127.0.0.1/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer even-a", "Content-Type": "application/json" },
      body,
      duplex: "half",
    }),
  );
  try {
    assert.equal((await bounded(second)).status, 504);
  } finally {
    cancel.resolve();
    try {
      source.close();
    } catch {
      /* The fixed implementation has already cancelled this source. */
    }
    await second;
  }
});

test("late submit completion retries failed cleanup even when the host cleanup context is closed", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const gate = Promise.withResolvers();
  const inserting = f.store.insertUnlessErased.bind(f.store);
  const insert = f.store.insert.bind(f.store);
  const remove = f.store.remove.bind(f.store);
  let oldId;
  let unavailable = true;
  f.store.insertUnlessErased = async (record) => {
    if (!oldId) {
      oldId = record.id;
      await gate.promise;
    }
    return inserting(record);
  };
  f.store.insert = async (record) => {
    if (unavailable && record.kind === "erased-utterance") throw new Error("synthetic unavailable store");
    return insert(record);
  };
  f.store.remove = async (...args) => {
    if (unavailable && args[2] === oldId) throw new Error("synthetic unavailable store");
    return remove(...args);
  };
  const adapter = new CustomAgentAdapter({
    relay: f.relay,
    store: f.store,
    timeoutMs: 25,
    pollMs: 2,
    authenticate: async () => connections.a,
    waitUntil: () => {
      throw new Error("synthetic closed request context");
    },
  });
  const first = adapter.handle(chat());
  try {
    await until(() => oldId !== undefined);
    assert.equal((await bounded(first)).status, 504);
    unavailable = false;
    gate.resolve();
    await until(() => f.events.length === 1);
    await new Promise(setImmediate);
    const page = await f.rpc("dot-a", "tools/call", { name: "get_pending_utterances", arguments: {} });
    assert.deepEqual(JSON.parse(page.body.result.content[0].text).utterances, []);
    const next = adapter.handle(chat());
    await until(() => f.events.length === 2);
    await f.reply("dot-a", f.events[1].data.utterance_id, "new turn final");
    assert.equal((await (await bounded(next)).json()).choices[0].message.content, "new turn final");
  } finally {
    unavailable = false;
    gate.resolve();
    await first;
    await new Promise(setImmediate);
  }
});

test("a new valid question replaces the same device without an abort signal; invalid input cannot replace it", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const first = f.adapter.handle(chat());
  await until(() => f.events.length === 1);
  const oldId = f.events[0].data.utterance_id;
  assert.equal((await f.adapter.handle(chat("even-a", "", { messages: [] }))).status, 400);
  const next = f.adapter.handle(
    chat("even-a", "replacement", { temperature: 0, user: "ignored", stream_options: { include_usage: true } }),
  );
  try {
    await until(() => f.events.length === 2);
    assert.equal((await bounded(first)).status, 499);
    await f.reply("dot-a", oldId, "old answer");
    await f.reply("dot-a", f.events[1].data.utterance_id, "replacement answer");
    assert.equal((await (await next).json()).choices[0].message.content, "replacement answer");
  } finally {
    await first;
    await next;
  }
});

for (const stage of ["auth", "body", "status"])
  for (const completed of [false, true]) {
    test(`arrival order survives delayed ${stage} even when newer valid turn is ${completed ? "complete" : "pending"}`, async (t) => {
      const f = await fixture(t);
      await f.subscribe();
      const gate = Promise.withResolvers();
      let entered = false;
      let firstAuth = true;
      const adapter = new CustomAgentAdapter({
        store: f.store,
        relay: f.relay,
        pollMs: 2,
        timeoutMs: 1000,
        authenticate: async () => {
          if (stage === "auth" && firstAuth) {
            firstAuth = false;
            entered = true;
            await gate.promise;
          }
          return connections.a;
        },
      });
      const status = f.relay.status.bind(f.relay);
      if (stage === "status")
        f.relay.status = async (...args) => {
          if (!entered) {
            entered = true;
            await gate.promise;
          }
          return status(...args);
        };
      let source;
      const older =
        stage === "body"
          ? new Request("http://127.0.0.1/v1/chat/completions", {
              method: "POST",
              headers: { Authorization: "Bearer even-a", "Content-Type": "application/json" },
              duplex: "half",
              body: new ReadableStream({
                start(controller) {
                  source = controller;
                  entered = true;
                },
              }),
            })
          : chat("even-a", "older");
      const a = adapter.handle(older);
      try {
        await until(() => entered);
        const b = adapter.handle(chat("even-a", "newer"));
        await until(() => f.events.length === 1);
        const id = f.events[0].data.utterance_id;
        if (completed) {
          await f.reply("dot-a", id, "newer answer");
          assert.equal((await b).status, 200);
        }
        if (stage === "body") {
          source.enqueue(
            new TextEncoder().encode(
              JSON.stringify({ model: "openclaw", messages: [{ role: "user", content: "older" }] }),
            ),
          );
          source.close();
        }
        gate.resolve();
        assert.equal((await bounded(a)).status, 499);
        assert.equal(f.events.length, 1);
        if (!completed) {
          await f.reply("dot-a", id, "newer answer");
          assert.equal((await (await b).json()).choices[0].message.content, "newer answer");
        }
      } finally {
        gate.resolve();
        if (source) {
          try {
            source.close();
          } catch {}
        }
        await a;
      }
    });
  }

test("revocation while status is delayed cannot admit an already authenticated request", async (t) => {
  const f = await fixture(t);
  await f.subscribe();
  const gate = Promise.withResolvers();
  let entered = false;
  const status = f.relay.status.bind(f.relay);
  f.relay.status = async (...args) => {
    entered = true;
    await gate.promise;
    return status(...args);
  };
  const pending = f.adapter.handle(chat());
  try {
    await until(() => entered);
    const owner = JSON.stringify([
      "custom-agent",
      connections.a.owner,
      connections.a.deviceId,
      connections.a.connectionId,
    ]);
    f.adapter.cancel(owner, connections.a.deviceId);
    gate.resolve();
    assert.equal((await bounded(pending)).status, 499);
    assert.equal(f.events.length, 0);
  } finally {
    gate.resolve();
    await pending;
  }
});

test("revocation before an authentication snapshot resolves prevents even entering status", async (t) => {
  const f = await fixture(t);
  const gate = Promise.withResolvers();
  let entered = false;
  let statusCalls = 0;
  f.relay.status = async () => {
    statusCalls++;
    return { subscribed: true };
  };
  const adapter = new CustomAgentAdapter({
    store: f.store,
    relay: f.relay,
    timeoutMs: 100,
    authenticate: async () => {
      entered = true;
      await gate.promise;
      return connections.a;
    },
  });
  const pending = adapter.handle(chat());
  try {
    await until(() => entered);
    const owner = JSON.stringify([
      "custom-agent",
      connections.a.owner,
      connections.a.deviceId,
      connections.a.connectionId,
    ]);
    adapter.cancel(owner, connections.a.deviceId);
    gate.resolve();
    assert.equal((await pending).status, 499);
    assert.equal(statusCalls, 0);
    assert.equal(f.events.length, 0);
  } finally {
    gate.resolve();
    await pending;
  }
});

for (const stream of [false, true])
  for (const failure of ["hang", "reject", "changed"]) {
    test(`final credential ${failure} with stream=${stream} withholds text and preserves the request deadline`, async (t) => {
      const f = await fixture(t, async (event, rpc) => {
        await rpc("dot-a", "tools/call", {
          name: "reply_to_g2",
          arguments: { utterance_id: event.data.utterance_id, text: "WITHHELD FINAL TEXT" },
        });
      });
      await f.subscribe();
      let lookups = 0;
      const gate = Promise.withResolvers();
      const adapter = new CustomAgentAdapter({
        store: f.store,
        relay: f.relay,
        timeoutMs: 60,
        pollMs: 2,
        authenticate: async () => {
          if (++lookups < 3) return connections.a;
          if (failure === "hang") return gate.promise;
          if (failure === "changed") return connections.b;
          throw new Error("synthetic private lookup failure");
        },
      });
      try {
        const response = await bounded(adapter.handle(chat("even-a", "question", { stream })));
        const text = await bounded(response.text());
        assert(!text.includes("WITHHELD FINAL TEXT"));
        assert(!text.includes("synthetic private"));
        const code = failure === "hang" ? 504 : failure === "changed" ? 401 : 500;
        if (stream) {
          assert.match(text, new RegExp(`"code":${code}`));
          assert(!text.includes("[DONE]"));
        } else assert.equal(response.status, code);
        assert.equal(lookups, 3);
      } finally {
        gate.resolve(connections.a);
        await new Promise(setImmediate);
      }
    });
  }
