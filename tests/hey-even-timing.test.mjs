import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { database } from "./helpers/d1.mjs";
import { TestRelay } from "./helpers/relay.mjs";
import { D1Store } from "../lib/relay/store.ts";
import { recentHeyEvenTiming, heyEvenTimingQuery } from "../lib/custom-agent/timing.ts";

const bindings = {};
globalThis.__heyEvenTimingEnv = bindings;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") return { url: "timing-test:cloudflare", shortCircuit: true };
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
    if (url === "timing-test:cloudflare")
      return { format: "module", source: "export const env = globalThis.__heyEvenTimingEnv;", shortCircuit: true };
    return nextLoad(url, context);
  },
});
const { GET } = await import("../app/api/hey-even/timing/route.ts");
const now = Date.parse("2027-01-02T00:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const expected = {
  created_to_webhook_ms: 400,
  created_to_ack_ms: 3000,
  created_to_final_ms: 20000,
  webhook_to_final_ms: 19600,
};
function fixture(
  db,
  {
    owner = "alice",
    id = "slow",
    start = now - 60000,
    device = "custom-agent:synthetic",
    duration = 20000,
    status = "replied",
    accepted = 400,
    ack = 3000,
    category = "accepted",
    final = true,
  } = {},
) {
  const put = (kind, key, value) =>
    db.sqlite
      .prepare("INSERT OR REPLACE INTO relay_records VALUES (?,?,?,?,NULL)")
      .run(owner, kind, key, JSON.stringify(value));
  put("utterance", id, {
    deviceId: device,
    status,
    createdAt: iso(start),
    text: "PRIVATE QUESTION",
    reply: "PRIVATE ANSWER",
    ...(accepted === null ? {} : { lastDelivery: { category, at: iso(start + accepted) } }),
  });
  if (final)
    put("message", `reply_${id}`, {
      deviceId: device,
      stage: "final",
      createdAt: iso(start + duration),
      text: "PRIVATE ANSWER",
    });
  if (ack !== null)
    put("message", `ack_${id}`, { deviceId: device, stage: "ack", createdAt: iso(start + ack), text: "PRIVATE ACK" });
}
const request = (owner = "alice", query = "") =>
  new Request(`https://relay.test/api/hey-even/timing${query}`, {
    headers: owner ? { "oai-authenticated-user-id": owner } : {},
  });

test("timing GET authenticates first, ignores owner selectors, returns only durations and never writes or logs", async (t) => {
  const db = database();
  bindings.DB = db;
  t.after(() => {
    delete bindings.DB;
    db.sqlite.close();
  });
  fixture(db, { start: Date.now() - 60000 });
  fixture(db, { owner: "bob", start: Date.now() - 50000, duration: 30000 });
  const before = db.sqlite.prepare("SELECT total_changes() n").get().n;
  for (const method of ["log", "warn", "error"])
    t.mock.method(console, method, () => assert.fail("diagnostic must not log"));
  const unauthenticated = await GET(request(null, "?owner=alice"));
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.headers.get("cache-control"), "no-store");
  const response = await GET(request("alice", "?owner=bob&id=slow&token=ignored"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.deepEqual(await response.json(), { timing: expected });
  assert.deepEqual(await (await GET(request("nobody"))).json(), { timing: null });
  assert.equal(db.sqlite.prepare("SELECT total_changes() n").get().n, before);
  delete bindings.DB;
  assert.equal((await GET(request())).status, 503);
  assert.equal((await GET(request(null))).status, 401);
  bindings.DB = {
    prepare() {
      throw new Error("PRIVATE SQL ERROR");
    },
  };
  const failed = await GET(request());
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "Request could not be completed" });
  assert.equal(failed.headers.get("cache-control"), "no-store");
});

test("D1 selects latest retained slow completed Hey Even, excluding Lens, other accounts, expiry, pending and missing final", async (t) => {
  const db = database();
  t.after(() => db.sqlite.close());
  fixture(db);
  for (const options of [
    { owner: "bob" },
    { device: "lens" },
    { device: "CUSTOM-AGENT:wrong-case" },
    { duration: 14999 },
    { status: "pending" },
    { final: false },
    { start: now - 30 * 86400000 },
    { start: now - 30 * 86400000 - 1 },
    { start: now - 10000 },
    { start: now + 10000 },
  ])
    fixture(db, { id: `excluded-${JSON.stringify(options)}`, start: now - 40000, ...options });
  assert.deepEqual({ ...(await recentHeyEvenTiming(db, "alice", now)) }, expected);
  fixture(db, { id: "latest", start: now - 30000, duration: 15000 });
  assert.equal((await recentHeyEvenTiming(db, "alice", now)).created_to_final_ms, 15000);
  db.sqlite.prepare("DELETE FROM relay_records WHERE owner = ?").run("alice");
  assert.equal(await recentHeyEvenTiming(db, "alice", now), null);
});

test("D1 reports missing, failed, invalid and out-of-order webhook/ack observations as null", async (t) => {
  const db = database();
  t.after(() => db.sqlite.close());
  for (const options of [
    { accepted: null, ack: null },
    { accepted: -1, ack: -1 },
    { accepted: 20001, ack: 20001 },
    { category: "http_5xx", ack: null },
  ]) {
    fixture(db, options);
    const timing = await recentHeyEvenTiming(db, "alice", now);
    assert.deepEqual(
      { ...timing },
      { ...expected, created_to_webhook_ms: null, created_to_ack_ms: null, webhook_to_final_ms: null },
    );
  }
  fixture(db);
  db.sqlite.exec("UPDATE relay_records SET value = json_set(value, '$.createdAt', 'invalid') WHERE kind = 'message'");
  assert.equal(await recentHeyEvenTiming(db, "alice", now), null);
});

test("synthetic retained history uses owner timeline and primary-key joins without sorting all conversations", async (t) => {
  const db = database();
  t.after(() => db.sqlite.close());
  db.sqlite.exec("BEGIN");
  for (let i = 0; i < 10000; i++) {
    fixture(db, { id: `fast-${i}`, start: now - 30000 - i, duration: 1000, ack: null, accepted: null });
    fixture(db, { owner: "bob", id: `foreign-${i}`, start: now - 30000 - i, ack: null });
  }
  fixture(db);
  db.sqlite.exec("COMMIT");
  const cutoff = iso(now - 30 * 86400000);
  const plan = db.sqlite
    .prepare(`EXPLAIN QUERY PLAN ${heyEvenTimingQuery}`)
    .all("alice", cutoff, iso(now), iso(now))
    .map((r) => r.detail)
    .join("\n");
  assert.match(plan, /SEARCH u USING INDEX relay_timeline_idx/);
  assert.match(plan, /SEARCH f USING INDEX sqlite_autoindex_relay_records_1/);
  assert.match(plan, /SEARCH a USING INDEX sqlite_autoindex_relay_records_1/);
  assert.doesNotMatch(plan, /SCAN |TEMP B-TREE/);
  const started = performance.now();
  assert.deepEqual({ ...(await recentHeyEvenTiming(db, "alice", now)) }, expected);
  const elapsed = performance.now() - started;
  assert(elapsed < 2000, `synthetic query exceeded 2s: ${elapsed}ms`);
  const rows = db.sqlite.prepare("SELECT COUNT(*) n FROM relay_records").get().n;
  t.diagnostic(
    `${rows} synthetic rows; 10000 newer own fast requests; local query ${elapsed.toFixed(1)}ms (not hosted D1 proof)`,
  );
});

test("production relay persistence yields 400/3000/20000ms and owner deletion removes the diagnostic", async (t) => {
  const db = database();
  t.after(() => db.sqlite.close());
  let clock = now - 60000;
  const start = clock;
  const store = new D1Store(db);
  const relay = new TestRelay(
    store,
    async () => {
      clock = start + 400;
      return { status: 202, body: "" };
    },
    () => clock,
  );
  await store.put({
    owner: "alice",
    kind: "subscription",
    id: "g2",
    expires_at: now + 60000,
    value: JSON.stringify({
      id: "synthetic",
      url: "https://synthetic.test/callback",
      secret: "synthetic",
      expiresAt: now + 60000,
    }),
  });
  const id = crypto.randomUUID();
  await relay.submit({ owner: "alice", id: "custom-agent:synthetic" }, { id, text: "PRIVATE QUESTION" });
  clock = start + 3000;
  await relay.acknowledge("alice", { utterance_id: id, text: "PRIVATE ACK" });
  clock = start + 20000;
  await relay.reply("alice", { utterance_id: id, text: "PRIVATE ANSWER" });
  assert.deepEqual({ ...(await recentHeyEvenTiming(db, "alice", now)) }, expected);
  await relay.deleteConversations("alice");
  assert.equal(await recentHeyEvenTiming(db, "alice", now), null);
});

async function syntheticSubscription(store) {
  await store.put({
    owner: "alice",
    kind: "subscription",
    id: "g2",
    expires_at: now + 60000,
    value: JSON.stringify({
      id: "synthetic",
      url: "https://synthetic.test/callback",
      secret: "synthetic",
      expiresAt: now + 60000,
    }),
  });
}

test("actual Relay excludes a 14s final timestamp even when its D1 write completes at 20s", async (t) => {
  const db = database();
  t.after(() => db.sqlite.close());
  const start = now - 60000;
  let clock = start;
  class DelayedReplyStore extends D1Store {
    async writeReply(record, previous, message) {
      assert.equal(JSON.parse(message.value).createdAt, iso(start + 14000));
      clock = start + 20000;
      return super.writeReply(record, previous, message);
    }
  }
  const store = new DelayedReplyStore(db);
  const relay = new TestRelay(
    store,
    async () => {
      clock = start + 400;
      return { status: 202, body: "" };
    },
    () => clock,
  );
  await syntheticSubscription(store);
  const id = crypto.randomUUID();
  await relay.submit({ owner: "alice", id: "custom-agent:synthetic" }, { id, text: "PRIVATE QUESTION" });
  clock = start + 3000;
  await relay.acknowledge("alice", { utterance_id: id, text: "PRIVATE ACK" });
  clock = start + 14000;
  await relay.reply("alice", { utterance_id: id, text: "PRIVATE ANSWER" });
  assert.equal(clock - start, 20000);
  assert.equal(JSON.parse((await store.get("alice", "utterance", id)).value).status, "replied");
  assert.equal(JSON.parse((await store.get("alice", "message", `reply_${id}`)).value).createdAt, iso(start + 14000));
  assert.equal(await recentHeyEvenTiming(db, "alice", now), null);
});

test("actual Relay final before webhook settlement leaves webhook timing null and final retry preserves first timestamp", async (t) => {
  const db = database();
  t.after(() => db.sqlite.close());
  const start = now - 60000;
  let clock = start;
  const store = new D1Store(db);
  const id = crypto.randomUUID();
  const relay = new TestRelay(
    store,
    async () => {
      clock = start + 20000;
      await relay.reply("alice", { utterance_id: id, text: "PRIVATE ANSWER" });
      clock = start + 21000;
      return { status: 202, body: "" };
    },
    () => clock,
  );
  await syntheticSubscription(store);
  await relay.submit({ owner: "alice", id: "custom-agent:synthetic" }, { id, text: "PRIVATE QUESTION" });
  const expectedRace = {
    created_to_webhook_ms: null,
    created_to_ack_ms: null,
    created_to_final_ms: 20000,
    webhook_to_final_ms: null,
  };
  assert.deepEqual({ ...(await recentHeyEvenTiming(db, "alice", now)) }, expectedRace);
  assert.equal(JSON.parse((await store.get("alice", "utterance", id)).value).lastDelivery, undefined);
  clock = start + 30000;
  await relay.reply("alice", { utterance_id: id, text: "PRIVATE ANSWER" });
  assert.equal(JSON.parse((await store.get("alice", "message", `reply_${id}`)).value).createdAt, iso(start + 20000));
  assert.deepEqual({ ...(await recentHeyEvenTiming(db, "alice", now)) }, expectedRace);
});
