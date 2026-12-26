import "./helpers/ts-resolve.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const { Gather } = await import("../lib/gather.ts");
import { importPairingSecret } from "../lib/relay/core.ts";
import { D1Store } from "../lib/relay/store.ts";
import { TestRelay, testPairingSecret } from "./helpers/relay.mjs";
import { database } from "./helpers/d1.mjs";

async function fixture() {
  const db = database(),
    store = new D1Store(db);
  let now = Date.now(),
    asks = 0,
    reads = 0,
    mode = "answered",
    alternate = false;
  const calls = [];
  const relay = new TestRelay(store, undefined, () => now);
  const gather = new Gather(
    store,
    importPairingSecret(testPairingSecret),
    async (url, init) => {
      const rpc = JSON.parse(init.body);
      const who = init.headers.Authorization.slice(7);
      calls.push({ who, name: rpc.params.name, args: rpc.params.arguments });
      let value;
      if (rpc.params.name === "agents.list")
        value = {
          agents: [
            { agentId: who + "-dot", name: "Dot" },
            ...(alternate ? [{ agentId: who + "-other", name: "Other" }] : []),
            { agentId: "guide", name: "Example" },
          ],
        };
      if (rpc.params.name === "agents.ask") {
        asks++;
        if (mode === "lost") throw Error("Lost response after dispatch");
        value = {
          status: mode,
          questionId: who + "-question",
          answer: mode === "answered" ? who + " answer" : undefined,
        };
      }
      if (rpc.params.name === "agents.result") {
        reads++;
        value = {
          status: mode,
          questionId: who + "-question",
          answer: mode === "answered" ? who + " answer" : undefined,
        };
      }
      return Response.json({
        jsonrpc: "2.0",
        id: rpc.id,
        result: { content: [{ type: "text", text: JSON.stringify(value) }] },
      });
    },
    () => now,
  );
  async function account(owner) {
    await gather.connect(owner, { access_token: owner, refresh_token: owner + "-refresh", expires_in: 3600 }, "lens");
    await gather.select(owner, owner + "-dot");
    return relay.authenticate((await relay.pair((await relay.pairing(owner)).code)).token);
  }
  return {
    db,
    store,
    gather,
    relay,
    account,
    calls,
    asks: () => asks,
    reads: () => reads,
    time: (ms) => (now += ms),
    mode: (value) => (mode = value),
    alternate: () => (alternate = true),
  };
}

test("two synthetic Gather accounts pair and deliver isolated correlated answers through production D1/Relay", async () => {
  const f = await fixture();
  try {
    const a = await f.account("gather:a"),
      b = await f.account("gather:b");
    assert.equal((await f.gather.agents(a.owner)).length, 1, "guide excluded");
    await assert.rejects(f.gather.select(b.owner, "gather:a-dot"));
    const id = randomUUID();
    await f.gather.submit(a, { id, text: "2 + 3?" }, f.relay);
    await f.gather.submit(b, { id, text: "6 + 1?" }, f.relay);
    assert.equal((await f.relay.messages(a))[0].text, "gather:a answer");
    assert.equal((await f.relay.messages(b))[0].text, "gather:b answer");
    assert.equal((await f.relay.messages(a))[0].utterance_id, id);
    await f.gather.submit(a, { id, text: "2 + 3?" }, f.relay);
    assert.equal(f.asks(), 2, "duplicate does not dispatch twice");
    await assert.rejects(f.gather.submit(a, { id, text: "different" }, f.relay));
    await f.gather.disconnect(b.owner, f.relay);
    await assert.rejects(f.gather.agents(b.owner));
    assert.equal((await f.relay.messages(a)).length, 1);
    const stored = await f.store.get(a.owner, "gather", "session");
    assert.ok(!stored.value.includes("access_token") && !stored.value.includes("refresh_token"));
  } finally {
    f.db.sqlite.close();
  }
});

test("pending answers long-poll only while needed, concurrent reads lease once and expire", async () => {
  const f = await fixture();
  try {
    const a = await f.account("gather:a");
    f.mode("waiting_for_answer");
    await f.gather.submit(a, { id: randomUUID(), text: "hello" }, f.relay);
    await f.gather.progress(a, f.relay);
    assert.equal(f.reads(), 0);
    f.time(21000);
    f.mode("answered");
    await Promise.all([f.gather.progress(a, f.relay), f.gather.progress(a, f.relay)]);
    assert.equal(f.reads(), 1);
    assert.equal((await f.relay.messages(a)).length, 1);
    await f.gather.progress(a, f.relay);
    assert.equal(f.reads(), 1, "no idle Gather polling");
    f.mode("waiting_for_answer");
    await f.gather.submit(a, { id: randomUUID(), text: "later" }, f.relay);
    f.time(301000);
    await f.gather.progress(a, f.relay);
    assert.equal(f.reads(), 1, "timeout never creates a new ask");
    assert.equal((await f.gather.recover(a.owner)).resumed, 1);
    f.mode("answered");
    await f.gather.progress(a, f.relay);
    assert.equal(f.asks(), 2, "explicit recovery only reads the original question");
    assert.equal(f.reads(), 2);
  } finally {
    f.db.sqlite.close();
  }
});

test("unknown dispatch never retries and another device cannot reuse its ID", async () => {
  const f = await fixture();
  try {
    const a = await f.account("gather:a");
    f.mode("lost");
    const input = { id: randomUUID(), text: "hello" };
    assert.equal((await f.gather.submit(a, input, f.relay)).status, "unknown");
    await Promise.all([f.gather.submit(a, input, f.relay), f.gather.submit(a, input, f.relay)]);
    f.time(60000);
    await f.gather.progress(a, f.relay);
    assert.equal(f.asks(), 1);
    await assert.rejects(f.gather.submit({ ...a, id: "other-device" }, input, f.relay));
  } finally {
    f.db.sqlite.close();
  }
});

test("concurrent token renewal is leased and encrypted records cannot move between tenants", async () => {
  const db = database(),
    store = new D1Store(db);
  let renewals = 0;
  const gather = new Gather(store, importPairingSecret(testPairingSecret), async () => {
    renewals++;
    await new Promise(setImmediate);
    return Response.json({ access_token: "renewed", refresh_token: "rotated", expires_in: 300 });
  });
  try {
    await gather.connect("gather:a", { access_token: "initial", refresh_token: "synthetic", expires_in: 1 }, "lens");
    const results = await Promise.allSettled([gather.token("gather:a"), gather.token("gather:a")]);
    assert.equal(renewals, 1);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(await gather.token("gather:a"), "renewed");
    const row = await store.get("gather:a", "gather", "session");
    await store.put({ ...row, owner: "gather:b" });
    await assert.rejects(gather.session("gather:b"));
  } finally {
    db.sqlite.close();
  }
});

test("refresh re-reads after acquiring lease when another request already rotated", async () => {
  const db = database(),
    store = new D1Store(db);
  let release, reached;
  const gate = new Promise((r) => (release = r)),
    at = new Promise((r) => (reached = r)),
    seen = [];
  const provider = async (_url, init) => {
    seen.push(init.body.get("refresh_token"));
    return Response.json({ access_token: "a1", refresh_token: "r1", expires_in: 300 });
  };
  const slow = new Proxy(store, {
    get(t, p) {
      if (p === "get")
        return async (o, k, id) => {
          if (id === "refresh") {
            reached();
            await gate;
          }
          return t.get(o, k, id);
        };
      return typeof t[p] === "function" ? t[p].bind(t) : t[p];
    },
  });
  const a = new Gather(store, importPairingSecret(testPairingSecret), provider),
    b = new Gather(slow, importPairingSecret(testPairingSecret), provider);
  try {
    await a.connect("gather:x", { access_token: "a0", refresh_token: "r0", expires_in: 1 }, "lens");
    const pending = b.token("gather:x");
    await at;
    await a.token("gather:x");
    release();
    await pending;
    assert.deepEqual(seen, ["r0"]);
  } finally {
    db.sqlite.close();
  }
});

test("unknown dispatch keeps dedup after one hour and default switch without plaintext", async () => {
  const f = await fixture();
  try {
    const a = await f.account("gather:a");
    f.mode("lost");
    const input = { id: randomUUID(), text: "private question" };
    await f.gather.submit(a, input, f.relay);
    f.alternate();
    await f.gather.select(a.owner, a.owner + "-other");
    f.time(3600001);
    await f.gather.progress(a, f.relay);
    await f.gather.submit(a, input, f.relay);
    assert.equal(f.asks(), 1);
    assert.ok(!(await f.store.get(a.owner, "gather-job", input.id)).value.includes(input.text));
    await f.gather.disconnect(a.owner, f.relay);
    assert.equal((await f.store.list(a.owner, "gather-job")).length, 0);
  } finally {
    f.db.sqlite.close();
  }
});

test("disconnect between session check and reply persistence cannot commit a late answer", async () => {
  const f = await fixture();
  try {
    const a = await f.account("gather:a");
    await f.gather.submit(a, { id: randomUUID(), text: "positive control" }, f.relay);
    assert.equal((await f.relay.messages(a)).length, 1, "positive control returns a device-targeted stored reply");
    const original = f.store.writeReply.bind(f.store),
      id = randomUUID();
    f.store.writeReply = async (...args) => {
      await f.gather.disconnect(a.owner, f.relay);
      return original(...args);
    };
    await f.gather.submit(a, { id, text: "late answer" }, f.relay);
    assert.equal(
      f.db.sqlite
        .prepare(
          "SELECT COUNT(*) AS n FROM relay_records WHERE owner = ? AND kind = 'message' AND json_extract(value,'$.utterance_id') = ?",
        )
        .get(a.owner, id).n,
      0,
    );
  } finally {
    f.db.sqlite.close();
  }
});

test("erase removes dispatch records with conversation tombstones and preserves replay refusal", async () => {
  const f = await fixture();
  try {
    const device = await f.account("gather:a"),
      input = { id: randomUUID(), text: "private text to erase" };
    f.mode("waiting_for_answer");
    await f.gather.submit(device, input, f.relay);
    await f.gather.erase(device.owner, f.relay);
    assert.equal((await f.store.list(device.owner, "gather-job")).length, 0);
    assert.equal(
      f.db.sqlite.prepare("SELECT count(*) AS n FROM relay_records WHERE value LIKE '%private text to erase%'").get().n,
      0,
    );
    await assert.rejects(f.gather.submit(device, input, f.relay));
    assert.equal(f.asks(), 1);
  } finally {
    f.db.sqlite.close();
  }
});

test("refresh preserves a selection changed during the provider exchange", async () => {
  const db = database(),
    store = new D1Store(db);
  let gather;
  gather = new Gather(store, importPairingSecret(testPairingSecret), async () => {
    const current = await gather.session("gather:a");
    await store.compareAndSwap(
      { ...current.row, value: await gather.seal("gather:a", { ...current.value, agent: "changed" }) },
      current.row.value,
    );
    return Response.json({ access_token: "new", refresh_token: "rotated", expires_in: 300 });
  });
  try {
    await gather.connect("gather:a", { access_token: "old", refresh_token: "r0", expires_in: 1 }, "lens");
    await gather.token("gather:a");
    const current = await gather.session("gather:a");
    assert.equal(current.value.agent, "changed");
    assert.equal(current.value.tokens.refresh_token, "rotated");
  } finally {
    db.sqlite.close();
  }
});

test("an MCP error after accepted dispatch remains unknown and is never resent", async () => {
  const db = database(),
    store = new D1Store(db),
    relay = new TestRelay(store);
  let asks = 0;
  const g = new Gather(store, importPairingSecret(testPairingSecret), async (_url, init) => {
    const p = JSON.parse(init.body).params;
    if (p.name === "agents.list")
      return Response.json({
        result: { content: [{ type: "text", text: JSON.stringify({ agents: [{ agentId: "a", name: "A" }] }) }] },
      });
    asks++;
    return Response.json({
      result: { isError: true, content: [{ type: "text", text: "RATE_LIMITED after dispatch" }] },
    });
  });
  try {
    await g.connect("gather:x", { access_token: "a", refresh_token: "r", expires_in: 3600 }, "lens");
    await g.select("gather:x", "a");
    const d = await relay.authenticate((await relay.pair((await relay.pairing("gather:x")).code)).token),
      q = { id: randomUUID(), text: "hello" };
    assert.equal((await g.submit(d, q, relay)).status, "unknown");
    await g.submit(d, q, relay);
    assert.equal(asks, 1);
  } finally {
    db.sqlite.close();
  }
});

test("local disconnect still revokes devices and permits reconnect with unreadable authorization", async () => {
  const f = await fixture();
  try {
    const d = await f.account("gather:a"),
      code = (await f.relay.pairing(d.owner)).code;
    const paired = await f.relay.pair(code);
    const rotated = new Gather(f.store, importPairingSecret(Buffer.alloc(32, 7).toString("base64")), async () => {
      throw Error("must not call provider without readable token");
    });
    const result = await rotated.disconnect(d.owner, f.relay);
    assert.equal(result.remoteRevocation, "unavailable");
    assert.equal(await f.store.get(d.owner, "gather", "session"), null);
    await assert.rejects(f.relay.authenticate(paired.token));
    await assert.rejects(f.relay.pair(code));
  } finally {
    f.db.sqlite.close();
  }
});

test("erase between dispatch claim and relay creation never permits two asks for one ID", async () => {
  const f = await fixture();
  try {
    const d = await f.account("gather:a"),
      q = { id: randomUUID(), text: "hello" };
    let once = true;
    const original = f.relay.submit.bind(f.relay);
    f.relay.submit = async (...args) => {
      if (once) {
        once = false;
        await f.gather.erase(d.owner, f.relay);
      }
      return original(...args);
    };
    await assert.rejects(f.gather.submit(d, q, f.relay));
    await assert.rejects(f.gather.submit(d, q, f.relay));
    assert.equal(f.asks(), 0);
  } finally {
    f.db.sqlite.close();
  }
});

test("an erase during the claimed dispatch cannot permit a replay even with the same UUID", async () => {
  const f = await fixture();
  try {
    const d = await f.account("gather:a"),
      q = { id: randomUUID(), text: "hello" };
    let once = true;
    const original = f.store.insert.bind(f.store);
    f.store.insert = async (row) => {
      const inserted = await original(row);
      if (row.kind === "gather-job" && once) {
        once = false;
        await f.gather.erase(d.owner, f.relay);
      }
      return inserted;
    };
    await assert.rejects(f.gather.submit(d, q, f.relay));
    await assert.rejects(f.gather.submit(d, q, f.relay));
    assert.equal(f.asks(), 0);
  } finally {
    f.db.sqlite.close();
  }
});

test("old delivery notices expire and progress/status do not load the receipt history", async () => {
  const f = await fixture();
  try {
    const d = await f.account("gather:a");
    for (let i = 0; i < 500; i++)
      await f.store.insert({
        owner: d.owner,
        kind: "gather-job",
        id: randomUUID(),
        value: JSON.stringify({ device: d.id, status: "timeout", until: Date.now() - 7200000, next: 0 }),
        expires_at: Date.now() + 86400000,
      });
    const list = f.store.list.bind(f.store);
    f.store.list = async (owner, kind, ...args) => {
      assert.notEqual(kind, "gather-job", "poll must use bounded indexed queries");
      return list(owner, kind, ...args);
    };
    await f.gather.progress(d, f.relay);
    assert.equal(await f.gather.status(d), null);
  } finally {
    f.db.sqlite.close();
  }
});

test("Gather admits thirty distinct questions once each, rejects 31, and duplicate ingress is read-only", async () => {
  const f = await fixture();
  try {
    const d = await f.account("gather:a");
    let admissions = 0,
      sweeps = 0;
    const sweep = f.store.sweepExpired.bind(f.store);
    f.store.sweepExpired = async (...args) => {
      sweeps++;
      return sweep(...args);
    };
    const submit = f.relay.submit.bind(f.relay);
    f.relay.submit = async (...args) => {
      admissions++;
      return submit(...args);
    };
    let first;
    for (let i = 0; i < 30; i++) {
      const q = { id: randomUUID(), text: "q" + i };
      if (i === 0) first = q;
      await f.gather.submit(d, q, f.relay);
    }
    assert.equal(admissions, 30);
    assert.equal(sweeps, 30, "one housekeeping pass per admitted question");
    await f.gather.submit(d, first, f.relay);
    assert.equal(admissions, 30);
    assert.equal(sweeps, 30, "duplicate receipt does not repeat housekeeping");
    await assert.rejects(
      f.gather.submit(d, { id: randomUUID(), text: "31" }, f.relay),
      (error) => error.status === 429,
    );
    assert.equal(f.asks(), 30);
  } finally {
    f.db.sqlite.close();
  }
});

test("first progress expires all three overdue questions and still retrieves a fresh answer", async () => {
  const f = await fixture();
  try {
    const d = await f.account("gather:a");
    f.mode("waiting_for_answer");
    for (let i = 0; i < 3; i++) await f.gather.submit(d, { id: randomUUID(), text: "old" + i }, f.relay);
    f.time(301000);
    await f.gather.submit(d, { id: randomUUID(), text: "fresh" }, f.relay);
    f.time(21000);
    f.mode("answered");
    await f.gather.progress(d, f.relay);
    const rows = await f.store.list(d.owner, "gather-job");
    assert.equal(rows.filter((row) => JSON.parse(row.value).status === "timeout").length, 3);
    assert.equal(f.reads(), 1);
    assert.equal((await f.relay.messages(d)).length, 1);
  } finally {
    f.db.sqlite.close();
  }
});

test("matching retry during agent discovery reports sending with one admission and dispatch", async () => {
  const f = await fixture();
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  try {
    const a = await f.account("gather:a"),
      b = await f.account("gather:b");
    const other = await f.relay.authenticate((await f.relay.pair((await f.relay.pairing(a.owner)).code)).token);
    const agents = f.gather.agents.bind(f.gather);
    let reached;
    const at = new Promise((resolve) => (reached = resolve));
    f.gather.agents = async (owner) => {
      if (owner === a.owner) {
        reached();
        await gate;
      }
      return agents(owner);
    };
    let admissions = 0;
    const submit = f.relay.submit.bind(f.relay);
    f.relay.submit = (...args) => {
      admissions++;
      return submit(...args);
    };
    const q = { id: randomUUID(), text: "same question" };
    const first = f.gather.submit(a, q, f.relay);
    await at;
    try {
      assert.equal((await f.gather.submit(a, q, f.relay)).status, "sending");
      assert.equal(admissions, 0);
      assert.equal(f.asks(), 0);
      await assert.rejects(f.gather.submit(a, { ...q, text: "changed" }, f.relay), (e) => e.status === 409);
      await assert.rejects(f.gather.submit(other, q, f.relay), (e) => e.status === 409);
      await f.gather.submit(b, q, f.relay);
      assert.equal(f.asks(), 1, "other owner has an independent claim");
    } finally {
      release();
      await first;
    }
    assert.equal(admissions, 2, "one admission per owner, none for retries");
    assert.equal(f.asks(), 2);
  } finally {
    release();
    f.db.sqlite.close();
  }
});

test("erase while discovery is pending rejects the matching retry and the original without dispatch", async () => {
  const f = await fixture();
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  try {
    const d = await f.account("gather:a"),
      q = { id: randomUUID(), text: "erase this pending question" };
    let reached;
    const at = new Promise((resolve) => (reached = resolve)),
      agents = f.gather.agents.bind(f.gather);
    let paused = false;
    f.gather.agents = async (owner) => {
      if (!paused) {
        paused = true;
        reached();
        await gate;
      }
      return agents(owner);
    };
    const first = f.gather.submit(d, q, f.relay);
    await at;
    try {
      assert.equal((await f.gather.submit(d, q, f.relay)).status, "sending");
      const validate = f.relay.validateSubmission.bind(f.relay);
      f.relay.validateSubmission = async (...args) => {
        await f.gather.erase(d.owner, f.relay);
        return validate(...args);
      };
      await assert.rejects(f.gather.submit(d, q, f.relay), (e) => e.status === 410);
      f.relay.validateSubmission = validate;
      await assert.rejects(f.gather.submit(d, q, f.relay), (e) => e.status === 410);
    } finally {
      release();
      await assert.rejects(first, (e) => e.status === 410);
    }
    assert.equal(f.asks(), 0);
    assert.equal(await f.store.get(d.owner, "utterance", q.id), null);
  } finally {
    release();
    f.db.sqlite.close();
  }
});

test("expired credentials deny use and are removed on lookup or a bounded sweep without deleting live sessions", async () => {
  const f = await fixture();
  try {
    await f.account("gather:expired");
    await f.account("gather:expired-lookup");
    f.time(31 * 86400000);
    await f.account("gather:live");
    assert.equal(
      f.db.sqlite.prepare("SELECT count(*) n FROM relay_records WHERE kind='gather' AND id='session'").get().n,
      3,
    );
    await assert.rejects(f.gather.session("gather:expired-lookup"), (e) => e.status === 401);
    assert.equal(
      f.db.sqlite.prepare("SELECT count(*) n FROM relay_records WHERE kind='gather' AND id='session'").get().n,
      2,
    );
    await f.relay.sweepExpired();
    assert.equal(
      f.db.sqlite.prepare("SELECT count(*) n FROM relay_records WHERE kind='gather' AND id='session'").get().n,
      1,
    );
    assert.ok(await f.gather.session("gather:live"));
    await f.account("gather:lookup");
    f.time(31 * 86400000);
    await assert.rejects(f.gather.session("gather:lookup"), (e) => e.status === 401);
    assert.equal(await f.store.get("gather:lookup", "gather", "session"), null);
  } finally {
    f.db.sqlite.close();
  }
});

test("deployment configuration pins exact TEST origins and rejects absent, partial, LIVE or malformed settings", async () => {
  const { gatherConfiguration, LENS, GATHER } = await import("../lib/gather.ts");
  const origin = "https://lens-test.example",
    provider = "https://gather-test.example";
  assert.equal(gatherConfiguration(LENS).provider, GATHER);
  const trusted = { lensOrigin: origin, providerOrigin: provider };
  assert.equal(gatherConfiguration(origin, trusted).provider, provider);
  assert.equal(gatherConfiguration(origin, trusted).callback, origin + "/api/gather/callback");
  for (const config of [
    {},
    { lensOrigin: origin },
    { providerOrigin: provider },
    { ...trusted, providerOrigin: GATHER },
    { ...trusted, providerOrigin: provider + "/path" },
    { ...trusted, lensOrigin: LENS },
  ])
    assert.throws(() => gatherConfiguration(origin, config));
  assert.throws(() => gatherConfiguration("https://other.example", trusted));
  assert.throws(() => gatherConfiguration(LENS, trusted));
});

test("TEST runtime refuses sessions for another provider without making a request", async () => {
  const f = await fixture();
  try {
    const d = await f.account("gather:a");
    const testRuntime = new Gather(
      f.store,
      importPairingSecret(testPairingSecret),
      async () => {
        throw Error("no egress");
      },
      Date.now,
      "https://gather-test.example",
    );
    await assert.rejects(testRuntime.agents(d.owner), (e) => e.status === 401);
  } finally {
    f.db.sqlite.close();
  }
});

test("TEST configuration rejects trailing-dot aliases of LIVE origins", async () => {
  const { gatherConfiguration, LENS, GATHER } = await import("../lib/gather.ts");
  const origin = "https://lens-test.example",
    provider = "https://gather-test.example";
  for (const providerOrigin of [GATHER + ".", provider + "."])
    assert.throws(
      () => gatherConfiguration(origin, { lensOrigin: origin, providerOrigin }),
      (e) => e.status === 503,
    );
  for (const lensOrigin of [LENS + ".", origin + "."])
    assert.throws(
      () => gatherConfiguration(lensOrigin, { lensOrigin, providerOrigin: provider }),
      (e) => e.status === 503,
    );
  assert.equal(gatherConfiguration(origin, { lensOrigin: origin, providerOrigin: provider }).provider, provider);
});

test("TEST disconnect cleans copied credentials locally without revoking another provider", async () => {
  for (const legacy of [false, true]) {
    const f = await fixture();
    try {
      const a = await f.account("gather:a"),
        b = await f.account("gather:b");
      const question = { id: randomUUID(), text: "kept synthetic text" };
      await f.relay.submit(a, question);
      if (legacy) {
        const row = await f.store.get(a.owner, "gather", "session");
        const value = await f.gather.open(a.owner, row.value);
        delete value.provider;
        await f.store.put({ ...row, value: await f.gather.seal(a.owner, value) });
      }
      const calls = [],
        provider = "https://gather-test.example";
      const testRuntime = new Gather(
        f.store,
        importPairingSecret(testPairingSecret),
        async (url) => {
          calls.push(url);
          return new Response();
        },
        Date.now,
        provider,
      );
      assert.equal((await f.store.list(a.owner, "device")).length, 1, "positive device-row control");
      const result = await testRuntime.disconnect(a.owner, f.relay);
      assert.deepEqual(result, { localDisconnected: true, remoteRevocation: "unavailable" });
      assert.equal(calls.length, 0, "readable copied credentials must never contact LIVE");
      assert.equal(await f.store.get(a.owner, "gather", "session"), null);
      assert.equal((await f.store.list(a.owner, "device")).length, 0);
      assert.ok(await f.store.get(a.owner, "utterance", question.id), "ordinary disconnect retains text");
      assert.ok(await f.gather.session(b.owner), "another owner remains connected");
      assert.equal((await f.store.list(b.owner, "device")).length, 1);
      await testRuntime.connect(
        a.owner,
        { access_token: "synthetic", refresh_token: "synthetic-r", expires_in: 3600 },
        "lens",
      );
      assert.equal((await testRuntime.disconnect(a.owner, f.relay)).remoteRevocation, "revoked");
      assert.deepEqual(calls, [provider + "/token/revocation"], "matching TEST provider still revokes normally");
    } finally {
      f.db.sqlite.close();
    }
  }
});
