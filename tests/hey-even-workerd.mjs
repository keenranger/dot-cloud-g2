// Run with the path to a task-local react-test-renderer package as the sole argument.
// No application dependency or provider account is installed or used by this harness.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
const root = fileURLToPath(new URL("../", import.meta.url));
const deps = path.join(root, "node_modules/.pnpm");
const pkg = (prefix) =>
  createRequire(
    path.join(
      deps,
      fs.readdirSync(deps).find((name) => name.startsWith(prefix)),
      "node_modules",
      prefix.split("@")[0],
      "package.json",
    ),
  );
const esbuild = pkg("esbuild@")("esbuild");
const { Miniflare, Response: WorkerResponse } = pkg("miniflare@")("miniflare");
const bundled = await esbuild.build({
  entryPoints: [path.join(root, "tests/helpers/hey-even-worker.ts")],
  bundle: true,
  format: "esm",
  write: false,
  external: ["cloudflare:*"],
  nodePaths: [path.join(root, "node_modules")],
});
const events = [];
const mf = new Miniflare({
  modules: true,
  script: bundled.outputFiles[0].text,
  cf: false,
  host: "127.0.0.1",
  port: 0,
  compatibilityDate: "2026-05-15",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: { DB: "synthetic" },
  outboundService: async (request) => {
    assert.equal(new URL(request.url).hostname, "connectors.api.openai.com");
    const body = await request.json();
    if (body.type === "verification") return WorkerResponse.json({ challenge: body.challenge });
    events.push(body);
    return new WorkerResponse(null, { status: 202 });
  },
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await sleep(10);
  }
  throw new Error("Synthetic condition timed out");
}
try {
  const base = String(await mf.ready);
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const db = await mf.getD1Database("DB");
  for (const name of fs
    .readdirSync(path.join(root, "drizzle"))
    .filter((name) => name.endsWith(".sql"))
    .sort())
    for (const sql of fs.readFileSync(path.join(root, "drizzle", name), "utf8").split("--> statement-breakpoint"))
      if (sql.trim()) await db.prepare(sql).run();
  const realFetch = globalThis.fetch;
  const owner = { "oai-authenticated-user-id": "synthetic-owner", Origin: new URL(base).origin };
  const call = (route, options = {}) => realFetch(new URL(route, base), options);
  async function rpc(method, params) {
    const response = await call("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "oai-authenticated-user-id": "synthetic-owner" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await response.json()).result;
  }
  const reply = (id, text) => rpc("tools/call", { name: "reply_to_g2", arguments: { utterance_id: id, text } });
  await rpc("events/subscribe", {
    name: "utterance.created",
    arguments: { session_id: "g2" },
    delivery: {
      mode: "webhook",
      url: "https://connectors.api.openai.com/synthetic",
      secret: `whsec_${Buffer.alloc(32, 9).toString("base64")}`,
    },
  });
  // Render the real component with React, using only a synthetic clipboard/focus host.
  const rendererRequire = createRequire(fs.realpathSync(path.resolve(process.argv[2])));
  const React = rendererRequire("react");
  const { create, act } = rendererRequire("react-test-renderer");
  const work = fs.mkdtempSync(path.join(tmpdir(), "hey-even-ui-"));
  const ui = await esbuild.build({
    entryPoints: [path.join(root, "app/components/hey-even.tsx")],
    bundle: true,
    format: "cjs",
    write: false,
    plugins: [
      {
        name: "same-react",
        setup(build) {
          build.onResolve({ filter: /^react(?:\/.*)?$/ }, (args) => ({
            path: rendererRequire.resolve(args.path),
            external: true,
          }));
        },
      },
    ],
  });
  const componentPath = path.join(work, "component.cjs");
  fs.writeFileSync(componentPath, ui.outputFiles[0].text);
  const Component = createRequire(componentPath)(componentPath).default;
  let copied = "";
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  Object.defineProperty(globalThis, "navigator", {
    value: {
      clipboard: {
        writeText: async (text) => {
          copied = text;
        },
      },
    },
    configurable: true,
  });
  globalThis.fetch = (route, options = {}) => call(route, { ...options, headers: { ...owner, ...options.headers } });
  let rendered;
  const mount = async () => {
    await act(async () => {
      rendered = create(React.createElement(Component, { locale: "en" }), { createNodeMock: () => ({ focus() {} }) });
    });
  };
  const button = (label) =>
    rendered.root.findAllByType("button").find((node) => node.children.join("").startsWith(label));
  const click = async (label) => {
    await act(async () => {
      await button(label).props.onClick();
    });
  };
  await mount();
  await until(async () => {
    await act(async () => {
      await sleep(10);
    });
    return !button("Create Hey Even").props.disabled;
  });
  await click("Create Hey Even");
  await until(async () => {
    await act(async () => {
      await sleep(10);
    });
    return !!button("Copy credential");
  });
  await click("Copy credential");
  const token = copied;
  assert.match(token, /^he_[a-f0-9]{64}$/);
  assert.equal((await call("/v1/models", { headers: { Authorization: `Bearer ${token}` } })).status, 200);
  const ask = (text, stream = false, credential = token) => {
    let req;
    const done = new Promise((resolve) => {
      req = http.request(
        new URL("/v1/chat/completions", base),
        {
          method: "POST",
          agent: false,
          headers: {
            Authorization: `Bearer ${credential}`,
            "Content-Type": "application/json",
            "x-openclaw-agent-id": "main",
          },
        },
        (response) => {
          let body = "";
          response.on("data", (chunk) => (body += chunk));
          response.on("end", () => resolve({ status: response.statusCode, body }));
          response.on("error", () => resolve({ status: "closed" }));
        },
      );
      req.on("error", () => resolve({ status: "closed" }));
      req.end(
        JSON.stringify({
          model: "openclaw",
          messages: [{ role: "user", content: text }],
          stream,
          temperature: 0,
          max_tokens: 200,
          user: "ignored",
        }),
      );
    });
    return { req, done };
  };
  const ledger = async () => await (await call("/__fixture-arrivals")).json();
  const delayedBody = (credential, name) => {
    let req;
    const done = new Promise((resolve) => {
      req = http.request(
        new URL("/v1/chat/completions", base),
        {
          method: "POST",
          agent: false,
          headers: {
            Authorization: `Bearer ${credential}`,
            "Content-Type": "application/json",
            "x-fixture-arrival": name,
          },
        },
        (response) => {
          let body = "";
          response.on("data", (chunk) => (body += chunk));
          response.on("end", () => resolve({ status: response.statusCode, body }));
        },
      );
      req.on("error", () => resolve({ status: "closed" }));
      req.write('{"model":"openclaw","messages":');
    });
    return { done, release: () => req.end('[{"role":"user","content":"older delayed body"}]}') };
  };
  for (const invalidNewer of [false, true]) {
    const authCount = (await ledger()).filter((item) => item === "authenticated").length;
    const count = events.length;
    const older = delayedBody(token, `ordering-${invalidNewer}`);
    await until(async () => (await ledger()).filter((item) => item === "authenticated").length > authCount);
    if (invalidNewer) {
      assert.equal(
        (
          await call("/v1/chat/completions", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ model: "openclaw", messages: [] }),
          })
        ).status,
        400,
      );
      older.release();
      await until(() => events.length === count + 1);
      await reply(events.at(-1).data.utterance_id, "valid older answer");
      assert.equal((await older.done).status, 200);
    } else {
      const newer = ask("newer completed question");
      await until(() => events.length === count + 1);
      await reply(events.at(-1).data.utterance_id, "newer final");
      assert.equal((await newer.done).status, 200);
      older.release();
      assert.equal((await older.done).status, 499);
      assert.equal(events.length, count + 1);
    }
  }
  const issuedResponse = await call("/api/hey-even", { method: "POST", headers: owner });
  const delayedCredential = await issuedResponse.json();
  const authCount = (await ledger()).filter((item) => item === "authenticated").length;
  const count = events.length;
  const revokedBody = delayedBody(delayedCredential.token, "revoked-body");
  await until(async () => (await ledger()).filter((item) => item === "authenticated").length > authCount);
  assert.equal(
    (
      await call("/api/hey-even", {
        method: "DELETE",
        headers: { ...owner, "Content-Type": "application/json" },
        body: JSON.stringify({ id: delayedCredential.id }),
      })
    ).status,
    200,
  );
  revokedBody.release();
  assert([401, 499].includes((await revokedBody.done).status));
  assert.equal(events.length, count);
  for (const stream of [false, true]) {
    const count = events.length;
    const first = ask("dropped synthetic question", stream);
    await until(() => events.length === count + 1);
    const oldId = events.at(-1).data.utterance_id;
    first.req.destroy();
    await first.done;
    await sleep(200);
    const invalid = await call("/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openclaw", messages: [] }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(
      (
        await db
          .prepare("SELECT json_extract(value,'$.status') status FROM relay_records WHERE kind='utterance' AND id=?")
          .bind(oldId)
          .first()
      ).status,
      "accepted",
    );
    const next = ask("replacement synthetic question", stream);
    await until(() => events.length === count + 2);
    await until(
      async () =>
        !(await db.prepare("SELECT id FROM relay_records WHERE kind='utterance' AND id=?").bind(oldId).first()),
    );
    assert.equal((await reply(oldId, "late synthetic answer")).isError, true);
    await reply(events.at(-1).data.utterance_id, "new synthetic answer");
    const result = await next.done;
    assert.equal(result.status, 200);
    assert(result.body.includes("new synthetic answer"));
    assert(!result.body.includes("late synthetic answer"));
  }
  await click("Hide");
  assert(!JSON.stringify(rendered.toJSON()).includes(token));
  await act(async () => rendered.unmount());
  await mount();
  await until(async () => {
    await act(async () => {
      await sleep(10);
    });
    return !!button("Revoke credential");
  });
  assert(!JSON.stringify(rendered.toJSON()).includes(token));
  const beforeRevocation = events.length;
  const pendingRevocation = ask("pending synthetic revocation");
  await until(() => events.length === beforeRevocation + 1);
  await click("Revoke credential");
  await until(async () => {
    await act(async () => {
      await sleep(10);
    });
    return !button("Revoke credential");
  });
  assert.equal((await call("/v1/models", { headers: { Authorization: `Bearer ${token}` } })).status, 401);
  assert.equal((await pendingRevocation.done).status, 499);
  // The dashboard passes its all-disconnect busy state to this real child component.
  await click("Create Hey Even");
  await click("Copy credential");
  const globalToken = copied;
  const otherAccount = await (
    await call("/api/hey-even", {
      method: "POST",
      headers: { ...owner, "oai-authenticated-user-id": "synthetic-other" },
    })
  ).json();
  const lensToken = "aa".repeat(32);
  await db
    .prepare("INSERT INTO relay_records(owner,kind,id,value,expires_at) VALUES (?,?,?, ?,NULL)")
    .bind(
      "synthetic-owner",
      "device",
      createHash("sha256").update(lensToken).digest("hex"),
      JSON.stringify({ id: "fixture-lens", createdAt: new Date().toISOString() }),
    )
    .run();
  const activeCount = events.length;
  const globalActive = ask("global disconnect active", false, globalToken);
  await until(() => events.length === activeCount + 1);
  const authenticated = (await ledger()).filter((item) => item === "authenticated").length;
  const globalPreparing = delayedBody(globalToken, "global-disconnect-preparing");
  await until(async () => (await ledger()).filter((item) => item === "authenticated").length > authenticated);
  await act(async () => {
    rendered.update(React.createElement(Component, { locale: "en", disabled: true }));
  });
  await act(async () => {
    await sleep(30);
  });
  assert(!JSON.stringify(rendered.toJSON()).includes(globalToken));
  const disconnected = await call("/api/devices/revoke", {
    method: "POST",
    headers: { ...owner, "Content-Type": "application/json" },
    body: JSON.stringify({ all: true }),
  });
  assert.equal(disconnected.status, 200);
  globalPreparing.release();
  assert.equal((await globalActive.done).status, 499);
  assert([401, 499].includes((await globalPreparing.done).status));
  assert.equal(events.length, activeCount + 1);
  assert.equal((await call("/v1/models", { headers: { Authorization: `Bearer ${globalToken}` } })).status, 401);
  assert.equal((await call("/api/device/messages", { headers: { Authorization: `Bearer ${lensToken}` } })).status, 401);
  assert.equal((await call("/v1/models", { headers: { Authorization: `Bearer ${otherAccount.token}` } })).status, 200);
  await act(async () => {
    rendered.update(React.createElement(Component, { locale: "en", disabled: false }));
  });
  await until(async () => {
    await act(async () => {
      await sleep(10);
    });
    return !button("Revoke credential") && !button("Create Hey Even").props.disabled;
  });
  assert(!JSON.stringify(rendered.toJSON()).includes(globalToken));
  await click("Create Hey Even");
  await click("Copy credential");
  const recovered = copied;
  const recoveryCount = events.length;
  const recovery = ask("global disconnect recovery", false, recovered);
  await until(() => events.length === recoveryCount + 1);
  await reply(events.at(-1).data.utterance_id, "recovery answer");
  assert.equal((await recovery.done).status, 200);
  await act(async () => rendered.unmount());
  globalThis.fetch = realFetch;
  console.log(
    "PASS synthetic UI/workerd ordering, invalid-request isolation, individual/all revocation before and after admission, owner/Lens isolation, reissue recovery and JSON/SSE reconnect; no credentials logged",
  );
} finally {
  await mf.dispose();
}
