// Two local workerd instances, one ephemeral D1, synthetic identities and intercepted webhooks only.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
const root = fileURLToPath(new URL("../", import.meta.url));
const deps = path.join(root, "node_modules/.pnpm");
const pkg = (name) =>
  createRequire(
    path.join(
      deps,
      fs.readdirSync(deps).find((item) => item.startsWith(name + "@")),
      "node_modules",
      name,
      "package.json",
    ),
  )(name);
const esbuild = pkg("esbuild");
const { Miniflare, Response: R } = pkg("miniflare");
const build = await esbuild.build({
  entryPoints: [path.join(root, "tests/helpers/hey-even-worker.ts")],
  bundle: true,
  format: "esm",
  write: false,
  external: ["cloudflare:*"],
  nodePaths: [path.join(root, "node_modules")],
  plugins: process.argv[2]
    ? [
        {
          name: "before-snapshot",
          setup(builder) {
            builder.onLoad({ filter: /\/lib\/custom-agent\/(adapter|host|credentials)\.ts$/ }, (args) => ({
              contents: fs.readFileSync(path.join(process.argv[2], path.basename(args.path)), "utf8"),
              loader: "ts",
              resolveDir: path.dirname(args.path),
            }));
          },
        },
      ]
    : [],
});
const events = [];
const worker = (name) => ({
  name,
  modules: true,
  script: build.outputFiles[0].text,
  compatibilityDate: "2026-05-15",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: { DB: "shared" },
  unsafeDirectSockets: [{ host: "127.0.0.1", port: 0 }],
  outboundService: async (request) => {
    assert.equal(new URL(request.url).hostname, "connectors.api.openai.com");
    const body = await request.json();
    if (body.type === "verification") return R.json({ challenge: body.challenge });
    events.push(body.data);
    return new R(null, { status: 202 });
  },
});
const mf = new Miniflare({ cf: false, host: "127.0.0.1", port: 0, workers: [worker("a"), worker("b")] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate) {
  for (let i = 0; i < 500; i++) {
    if (await predicate()) return;
    await sleep(10);
  }
  throw new Error("Synthetic event timed out");
}
try {
  await mf.ready;
  const A = String(await mf.unsafeGetDirectURL("a")),
    B = String(await mf.unsafeGetDirectURL("b"));
  const db = await mf.getD1Database("DB", "a");
  for (const file of fs
    .readdirSync(path.join(root, "drizzle"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    for (const sql of fs.readFileSync(path.join(root, "drizzle", file), "utf8").split("--> statement-breakpoint"))
      if (sql.trim()) await db.prepare(sql).run();
  const headers = (base, owner) => ({
    "oai-authenticated-user-id": owner,
    Origin: new URL(base).origin,
    "Content-Type": "application/json",
  });
  const issue = async (owner) =>
    (await fetch(A + "api/hey-even", { method: "POST", headers: headers(A, owner) })).json();
  const rpc = async (owner, method, params) =>
    (
      await (
        await fetch(B + "mcp", {
          method: "POST",
          headers: { "oai-authenticated-user-id": owner, "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        })
      ).json()
    ).result;
  const reply = (owner, id, text) =>
    rpc(owner, "tools/call", { name: "reply_to_g2", arguments: { utterance_id: id, text } });
  const revoke = (owner, credential, all) =>
    fetch(B + (all ? "api/devices/revoke" : "api/hey-even"), {
      method: all ? "POST" : "DELETE",
      headers: headers(B, owner),
      body: JSON.stringify(all ? { all: true } : { id: credential.id }),
    });
  const ask = (credential, text, stream) =>
    fetch(A + "v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${credential.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openclaw", messages: [{ role: "user", content: text }], stream }),
    }).then(async (response) => ({ status: response.status, body: await response.text() }));
  const model = (base, credential) =>
    fetch(base + "v1/models", { headers: { Authorization: `Bearer ${credential.token}` } }).then((r) => r.status);
  const other = await issue("synthetic-other");
  const failures = [];
  for (const all of [false, true])
    for (const stream of [false, true]) {
      const owner = `synthetic-${all}-${stream}`;
      await rpc(owner, "events/subscribe", {
        name: "utterance.created",
        arguments: { session_id: "g2" },
        delivery: {
          mode: "webhook",
          url: "https://connectors.api.openai.com/synthetic",
          secret: `whsec_${Buffer.alloc(32, 9).toString("base64")}`,
        },
      });
      const lens = createHash("sha256").update(owner).digest("hex");
      await db
        .prepare("INSERT INTO relay_records(owner,kind,id,value,expires_at) VALUES (?,'device',?,?,NULL)")
        .bind(
          owner,
          createHash("sha256").update(lens).digest("hex"),
          JSON.stringify({ id: "lens", createdAt: new Date().toISOString() }),
        )
        .run();
      const old = await issue(owner);
      let count = events.length;
      const pending = ask(old, "delivery", stream);
      await until(() => events.length === count + 1);
      const id = events.at(-1).utterance_id;
      const stillValid = await issue(owner);
      assert.equal((await ask(stillValid, "must not evict", false)).status, 409);
      assert.equal((await revoke(owner, old, all)).status, 200);
      await reply(owner, id, "WITHHELD SYNTHETIC ANSWER");
      const result = await pending;
      try {
        assert(!result.body.includes("WITHHELD SYNTHETIC ANSWER"));
        if (stream) {
          assert.match(result.body, /"code":401/);
          assert(!result.body.includes("[DONE]"));
        } else assert.equal(result.status, 401);
      } catch (error) {
        failures.push(`delivery all=${all} stream=${stream}: ${error.message}`);
      }
      const oldRecovery = await issue(owner);
      count = events.length;
      const waiting = ask(oldRecovery, "old recovery wait", stream);
      await until(() => events.length === count + 1);
      const oldId = events.at(-1).utterance_id;
      assert.equal((await revoke(owner, oldRecovery, all)).status, 200);
      const fresh = await issue(owner);
      count = events.length;
      const recovery = ask(fresh, "fresh recovery", false);
      const state = await Promise.race([
        recovery.then((r) => ({ done: r })),
        (async () => {
          await until(() => events.length > count);
          return { event: true };
        })(),
      ]);
      if (state.event) {
        await reply(owner, events.at(-1).utterance_id, "fresh normal answer");
        assert.equal((await recovery).status, 200);
      } else {
        failures.push(`recovery all=${all} stream=${stream}: status ${state.done.status}`);
        await reply(owner, oldId, "old cleanup answer");
      }
      const oldResult = await waiting;
      assert(!oldResult.body.includes("fresh normal answer"));
      assert.equal(await model(A, old), 401);
      assert.equal(await model(B, old), 401);
      assert.equal(await model(A, other), 200);
      assert.equal(await model(B, other), 200);
      assert.equal(
        (await fetch(A + "api/device/messages", { headers: { Authorization: `Bearer ${lens}` } })).status,
        all ? 401 : 200,
      );
    }
  assert.deepEqual(failures, []);
  console.log(
    "PASS two workerd instances/shared D1: individual/all revoke blocks JSON/SSE final content, only revoked waits allow reissue recovery, valid waits stay protected, other account and Lens scopes preserved",
  );
} finally {
  await mf.dispose();
}
