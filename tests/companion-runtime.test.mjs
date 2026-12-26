import test from "node:test";
import "./helpers/ts-resolve.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "../even-app/node_modules/typescript/lib/typescript.js";

// Execute the real companion entry point, replacing only the DOM/host/HTTP/WebSocket/wake-worker boundaries.
// No provider, account, device, or network credentials are used; the Soniox key below is a synthetic token.
const KEY = "synthetic-soniox-key-0001";
const DEVICE = JSON.stringify({ origin: "https://fixture.example", token: "synthetic-device-token" });
const PREFS = "dot-cloud-preferences-v1";
const LANGUAGE = "dot-cloud-language-v1";
const EVENT = {
  SCROLL_TOP: 1,
  SCROLL_BOTTOM: 2,
  DOUBLE_CLICK: 3,
  ENTER: 4,
  LEAVE: 5,
  ABNORMAL_EXIT: 6,
  SYSTEM_EXIT: 7,
  LONG_PRESS: 9,
  RELEASE: 10,
};
const events = `const OsEventTypeList = {CLICK_EVENT:0,SCROLL_TOP_EVENT:1,SCROLL_BOTTOM_EVENT:2,DOUBLE_CLICK_EVENT:3,FOREGROUND_ENTER_EVENT:4,FOREGROUND_EXIT_EVENT:5,ABNORMAL_EXIT_EVENT:6,SYSTEM_EXIT_EVENT:7,IMU_DATA_REPORT:8,LONG_PRESS_EVENT:9,LONG_PRESS_RELEASE_EVENT:10};`;
const sdk = /import \{[\s\S]*?\} from "@evenrealities\/even_hub_sdk";/;
const moduleUrl = (code) =>
  "data:text/javascript;base64," +
  Buffer.from(
    ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
      .outputText,
  ).toString("base64");
// The real SDK bundle needs a host WebView, so modules that only read its event enum get the same values inline.
const lifecycle = moduleUrl(
  readFileSync(new URL("../even-app/src/g2-lifecycle.ts", import.meta.url), "utf8").replace(sdk, events),
);
// The packaged wake worker needs a browser Worker; the companion only sees this detector interface.
const wakeModule = moduleUrl(
  "export const loadWakeDetector = (event, error, name) => globalThis.__wakeLoad(event, error, name);",
);
let boots = 0;

/** Boots a fresh copy of main.ts against fakes; every observable host call is recorded. */
async function boot(options = {}) {
  const names = [
    "document",
    "navigator",
    "window",
    "fetch",
    "setTimeout",
    "clearTimeout",
    "WebSocket",
    "__runtimeBridge",
    "__wakeLoad",
  ];
  const saved = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const elements = new Map();
  const listeners = new Map();
  const timers = new Map();
  let timerId = 0;
  const h = {
    // `language` is the saved choice a scenario starts with; without one the page starts in English.
    storage: new Map(
      Object.entries({ ...options.storage, ...(options.language ? { [LANGUAGE]: options.language } : {}) }),
    ),
    held: new Map(),
    readFail: new Set(options.readFail ?? []),
    writeFail: false,
    storageWrites: [],
    audio: [],
    audioResults: [],
    writes: [],
    shutdown: [],
    sockets: [],
    detectors: [],
    polls: 0,
    posts: [],
    listeners,
    timers,
    elements,
  };
  h.get = (id) => {
    if (!elements.has(id))
      elements.set(id, {
        value: "",
        textContent: "",
        checked: false,
        disabled: false,
        hidden: false,
        attributes: new Map(),
        setAttribute(name, value) {
          this.attributes.set(name, value);
        },
        removeAttribute(name) {
          this.attributes.delete(name);
          if (name === "href") delete this.href;
        },
        focus() {
          this.focused = true;
        },
        select() {
          this.selected = true;
        },
        click() {
          this.onclick?.();
        },
      });
    return elements.get(id);
  };
  h.get("origin").value = "https://hey-dots-g2.keenranger.chatgpt.site";
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      language: options.locale ?? "en-US",
      languages: options.languages,
      clipboard: { writeText: options.copy ?? (async () => {}) },
    },
  });
  // index.html ships both voice preferences checked.
  h.get("wake-enabled").checked = true;
  h.get("auto-send").checked = true;
  // Picks from the native language list as the page's change event does.
  h.choose = (value) => {
    h.get("language").value = value;
    h.get("language").onchange();
  };
  h.flush = async () => {
    for (let i = 0; i < 80; i++) await Promise.resolve();
  };
  // Storage reads named in `hold` stay pending until `release(key)`.
  const releases = new Map();
  for (const key of options.hold ?? []) h.held.set(key, new Promise((resolve) => releases.set(key, resolve)));
  h.release = async (key) => {
    releases.get(key)();
    await h.flush();
  };
  const host = {
    async createStartUpPageContainer(page) {
      h.startup = page;
      if (options.holdStartup) return new Promise((resolve) => (h.settleStartup = () => resolve(0)));
      return 0;
    },
    onEvenHubEvent(callback) {
      h.onHostEvent = callback;
    },
    async getLocalStorage(key) {
      if (h.held.has(key)) await h.held.get(key);
      if (h.readFail.has(key)) throw new Error("storage read failed");
      return h.storage.get(key) ?? "";
    },
    async setLocalStorage(key, value) {
      h.storageWrites.push([key, value]);
      if (h.writeFail) return false;
      h.storage.set(key, value);
      return true;
    },
    async audioControl(open, source) {
      const ok = h.audioResults.length ? h.audioResults.shift() : true;
      h.audio.push({ open, source, ok });
      return ok;
    },
    async textContainerUpgrade(update) {
      h.writes.push(update);
      return options.write ? options.write(update) : true;
    },
    async shutDownPageContainer(mode) {
      h.shutdown.push(mode);
      return options.shutdown ? options.shutdown(mode) : true;
    },
  };
  globalThis.document = {
    hidden: false,
    documentElement: { lang: "en" },
    getElementById: h.get,
    addEventListener: (n, c) => listeners.set(n, c),
  };
  globalThis.window = { addEventListener: (n, c) => listeners.set(n, c) };
  globalThis.__runtimeBridge = host;
  globalThis.fetch =
    options.fetch ??
    (async (_url, init) => {
      if (init?.method === "POST") {
        h.posts.push(init);
        return new Response(JSON.stringify({ status: "stored" }), { status: 200 });
      }
      h.polls++;
      return new Response(JSON.stringify({ messages: options.messages ?? [] }), { status: 200 });
    });
  globalThis.setTimeout = (callback, ms) => {
    const id = ++timerId;
    timers.set(id, { callback, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);
  globalThis.WebSocket = class {
    constructor(url, protocols) {
      this.url = url;
      this.protocols = protocols;
      this.readyState = 0;
      this.bufferedAmount = 0;
      this.sent = [];
      this.closed = false;
      h.sockets.push(this);
      queueMicrotask(() => {
        if (this.closed) return;
        this.readyState = 1;
        this.onopen?.();
      });
    }
    send(data) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
    reply(message) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  };
  globalThis.__wakeLoad = async (event, error) => {
    const detector = {
      event,
      error,
      appended: 0,
      listening: 0,
      disposed: false,
      listen() {
        this.listening++;
      },
      cancel() {},
      hold() {},
      finish() {},
      append(pcm) {
        this.appended += pcm.length;
      },
      dispose() {
        this.disposed = true;
      },
    };
    h.detectors.push(detector);
    return detector;
  };
  h.timer = (ms) => [...timers].find(([, timer]) => timer.ms === ms);
  h.fire = async (ms) => {
    const entry = h.timer(ms);
    assert.ok(entry, `a ${ms} ms timer is scheduled`);
    timers.delete(entry[0]);
    entry[1].callback();
    await h.flush();
  };
  h.pollTimers = () => [...timers.values()].filter((t) => t.ms === 2500).length;
  h.event = async (type, kind = "sysEvent") => {
    h.onHostEvent({ [kind]: { eventType: type } });
    await h.flush();
  };
  h.frame = async (bytes = 640) => {
    h.onHostEvent({ audioEvent: { source: "glasses", audioPcm: new Uint8Array(bytes) } });
    await h.flush();
  };
  h.opens = () => h.audio.filter((a) => a.open).length;
  h.last = () => h.audio.at(-1);
  h.restore = () => {
    for (const name of names) {
      const d = saved.get(name);
      if (d) Object.defineProperty(globalThis, name, d);
      else delete globalThis[name];
    }
  };
  try {
    let source = readFileSync(new URL("../even-app/src/main.ts", import.meta.url), "utf8");
    source = source.replace(
      sdk,
      `const AudioInputSource = {Glasses: "glasses", Phone: "phone"}; ${events}
       const CreateStartUpPageContainer = class {constructor(p){Object.assign(this,p)}};
       const TextContainerProperty = CreateStartUpPageContainer; const TextContainerUpgrade = CreateStartUpPageContainer;
       const waitForEvenAppBridge = async () => globalThis.__runtimeBridge;`,
    );
    source = source.replace('from "./g2-lifecycle.ts"', `from "${lifecycle}"`);
    source = source.replace('from "./wake-detector.ts"', `from "${wakeModule}"`);
    source = source.replace('import "./style.css";', "");
    source = source.replace(
      /from "(\.\/[^"]+)"/g,
      // The selected language is module state, so each boot gets its own locale instance.
      (_, path) =>
        `from "${new URL("../even-app/src/" + path.slice(2), import.meta.url).href}${path === "./locale.ts" ? `?boot=${boots + 1}` : ""}"`,
    );
    // Each boot is a separate module instance with its own state.
    await import(moduleUrl(`${source}\n// boot ${++boots}`));
    await h.flush();
  } catch (e) {
    h.restore();
    throw e;
  }
  return h;
}

/** Never asks the host to open the G2 microphone while an earlier stop is unconfirmed or a microphone is open. */
function assertNoConcurrentOpen(audio) {
  let state = "closed";
  for (const [i, call] of audio.entries()) {
    if (call.open) {
      assert.equal(state, "closed", `open #${i} requested while the microphone was ${state}`);
      if (call.ok) state = "open";
    } else state = call.ok ? "closed" : "unknown";
  }
}

const ready = { [PREFS]: "", "dot-cloud-device-v1": DEVICE, "dot-cloud-soniox-key-v1": KEY };

test("same-message display recovery, locked-phone polling, G2 foreground pause, unload and confirmed host exit", async () => {
  let failBody = true;
  let failHeader = true;
  const h = await boot({
    language: "ko",
    holdStartup: true,
    storage: { "dot-cloud-device-v1": DEVICE },
    messages: [{ message_id: "fixture-reply", text: "안경 답변 확인", createdAt: "2026-10-23T00:00:00Z" }],
    write(update) {
      if (update.containerID === 2 && failHeader) {
        failHeader = false;
        throw new Error("header rejected");
      }
      if (update.containerID === 1 && update.content === "안경 답변 확인" && failBody) {
        failBody = false;
        return false;
      }
      return true;
    },
  });
  const nextPoll = () => h.fire(2500);
  try {
    assert.ok(h.settleStartup);
    h.listeners.get("pagehide")({ persisted: false });
    assert.match(h.get("status").textContent, /페이지/, "an unload pause is named on the phone");
    h.settleStartup();
    await h.flush();
    assert.equal(h.polls, 0, "late startup cannot reactivate an unloaded page");
    assert.equal(h.pollTimers(), 0);
    h.listeners.get("pageshow")();
    await h.flush();
    assert.equal(h.get("reply").textContent, "안경 답변 확인");
    assert.match(h.get("display").textContent, /실패/);
    const bodies = () => h.writes.filter((w) => w.containerID === 1).length;
    const firstBodies = bodies();
    await nextPoll();
    assert.equal(bodies(), firstBodies + 1, "unchanged server reply retries its failed body");
    assert.match(h.get("display").textContent, /확인했습니다/);
    const acknowledgedBodies = bodies();
    await nextPoll();
    assert.equal(bodies(), acknowledgedBodies, "acknowledged reply keeps native scroll");
    // Phone visibility is not a lifecycle input at all: there is no hide gate to reinstate.
    assert.equal(h.listeners.has("visibilitychange"), false, "no phone visibility gate");
    document.hidden = true;
    const beforeLockPoll = h.polls;
    await nextPoll();
    assert.equal(h.polls, beforeLockPoll + 1, "phone lock does not pause a ready glasses session");
    h.listeners.get("pagehide")({ persisted: true });
    await h.flush();
    assert.equal(h.pollTimers(), 1, "a back-forward-cache pagehide is not an unload and keeps polling");
    await h.event(EVENT.LEAVE);
    assert.equal(h.pollTimers(), 0, "G2 foreground exit pauses polling");
    h.listeners.get("pagehide")({ persisted: false });
    h.onHostEvent({ sysEvent: { eventType: EVENT.ENTER } });
    h.onHostEvent({ textEvent: { eventType: EVENT.SCROLL_TOP } });
    await h.flush();
    assert.equal(h.pollTimers(), 0, "G2 events cannot resume an unloaded page");
    h.listeners.get("pageshow")();
    await h.flush();
    assert.equal(h.pollTimers(), 1, "pageshow resumes a single poll chain");
    h.onHostEvent({ sysEvent: { eventType: EVENT.ENTER } });
    h.listeners.get("pageshow")();
    await h.flush();
    assert.equal(h.pollTimers(), 1, "repeated resume keeps one poll chain");
    await h.event(EVENT.DOUBLE_CLICK, "textEvent");
    assert.deepEqual(h.shutdown, [1], "root double tap uses system confirmation");
    await nextPoll(); // A cancelled confirmation has not ended the session.
    h.listeners.get("pagehide")({ persisted: false });
    assert.equal(h.pollTimers(), 0, "unload stops polling");
    h.listeners.get("pageshow")();
    await h.flush();
    await h.event(EVENT.SYSTEM_EXIT);
    assert.equal(h.pollTimers(), 0, "confirmed host exit stops polling");
    assert.match(h.get("status").textContent, /종료/, "a host exit is named on the phone");
    const afterExit = h.polls;
    h.listeners.get("pageshow")();
    await h.flush();
    assert.equal(h.polls, afterExit, "a terminated session cannot resume");
  } finally {
    h.restore();
  }
});

test("a saved OFF is restored before any microphone opens, and explicit choices persist through SDK storage", async () => {
  const h = await boot({
    language: "ko",
    storage: { ...ready, [PREFS]: JSON.stringify({ wake: false, autoSend: false }) },
    hold: [PREFS],
  });
  try {
    // G2, pairing and the Soniox key are all ready; only the preference read is pending.
    assert.equal(h.pollTimers(), 1, "the session is otherwise ready");
    assert.equal(h.opens(), 0, "no microphone before the saved preference is known");
    assert.equal(h.get("wake-enabled").disabled, true, "the choice cannot be overwritten while it is being read");
    await h.release(PREFS);
    assert.equal(h.get("wake-enabled").checked, false);
    assert.equal(h.get("auto-send").checked, false);
    assert.equal(h.get("wake-enabled").disabled, false);
    assert.equal(h.opens(), 0, "a saved OFF never opens the microphone");
    assert.match(h.get("wake-status").textContent, /꺼짐/);
    assert.equal(
      h.storageWrites.filter(([key]) => key === PREFS).length,
      0,
      "restoring does not rewrite the saved choice",
    );
    // Turning it on is an explicit choice that is saved and opens only the G2 microphone.
    h.get("wake-enabled").checked = true;
    h.get("wake-enabled").onchange();
    await h.flush();
    assert.deepEqual(JSON.parse(h.storage.get(PREFS)), { wake: true, autoSend: false });
    assert.deepEqual(
      h.audio.map((a) => [a.open, a.source]),
      [[true, "glasses"]],
    );
    // A failed write is reported instead of claiming the choice will survive the next launch.
    h.writeFail = true;
    h.get("auto-send").checked = true;
    h.get("auto-send").onchange();
    await h.flush();
    assert.match(h.get("status").textContent, /설정을 저장하지 못/);
    assert.equal(h.get("auto-send").checked, true, "the choice still applies to this session");
    assert.deepEqual(JSON.parse(h.storage.get(PREFS)), { wake: true, autoSend: false });
    assert.equal(
      h.storageWrites.some(([key]) => key === "dot-cloud-soniox-key-v1"),
      false,
      "the key is never written",
    );
  } finally {
    h.restore();
  }
});

test("defaults apply only without a saved choice, and an unreadable choice keeps Hey dots off", async () => {
  const fresh = await boot({ language: "ko", storage: ready });
  try {
    assert.equal(fresh.get("wake-enabled").checked, true);
    assert.equal(fresh.get("auto-send").checked, true);
    assert.equal(fresh.opens(), 1, "default ON listens once everything is ready");
    assert.equal(fresh.storageWrites.filter(([key]) => key === PREFS).length, 0, "defaults are not written");
  } finally {
    fresh.restore();
  }
  const unreadable = await boot({ language: "ko", storage: ready, readFail: [PREFS] });
  try {
    assert.equal(unreadable.opens(), 0, "an unknown saved choice may be OFF, so the microphone stays closed");
    assert.equal(unreadable.get("wake-enabled").checked, false);
    assert.match(unreadable.get("status").textContent, /설정을 불러오지 못/);
    assert.equal(unreadable.get("wake-enabled").disabled, false, "the user can turn it on again");
  } finally {
    unreadable.restore();
  }
});

test("an unconfirmed G2 microphone stop is retried before any reopen, on resume and on a manual start", async () => {
  const h = await boot({ language: "ko", storage: ready });
  try {
    assert.equal(h.opens(), 1);
    h.audioResults.push(false);
    await h.event(EVENT.LEAVE);
    assert.deepEqual(h.last(), { open: false, source: "glasses", ok: false });
    assert.match(h.get("wake-status").textContent, /마이크가 아직 켜져 있을 수 있습니다/);
    // Resume retries the stop once; it fails again, so nothing opens.
    h.audioResults.push(false);
    await h.event(EVENT.ENTER);
    assert.equal(h.opens(), 1, "no reopen while the stop is unconfirmed");
    assert.match(h.get("wake-status").textContent, /마이크가 아직 켜져 있을 수 있습니다/);
    const attempts = h.audio.length;
    // Nothing retries on its own: polling and timers leave the microphone alone.
    await h.fire(2500);
    assert.equal(h.audio.length, attempts, "no automatic retry loop");
    // A long press retries the stop once, and on confirmation the manual capture opens the G2 microphone.
    await h.event(EVENT.LONG_PRESS, "textEvent");
    assert.deepEqual(
      h.audio.slice(attempts).map((a) => [a.open, a.ok]),
      [
        [false, true],
        [true, true],
      ],
    );
    assert.match(h.get("status").textContent, /녹음 중/);
    // An unconfirmed manual stop leaves Hey dots closed until a later trigger confirms it.
    h.audioResults.push(false);
    await h.frame();
    await h.event(EVENT.RELEASE, "textEvent");
    assert.match(h.get("status").textContent, /마이크가 아직 켜져 있을 수 있습니다/);
    const afterManual = h.opens();
    h.get("text").value = "";
    h.get("text").oninput();
    await h.flush();
    assert.equal(h.opens(), afterManual, "Hey dots does not reopen over an unconfirmed manual stop");
    await h.event(EVENT.LEAVE);
    await h.event(EVENT.ENTER);
    assert.equal(h.opens(), afterManual + 1, "a confirmed stop on resume lets Hey dots listen again");
    assertNoConcurrentOpen(h.audio);
  } finally {
    h.restore();
  }
});

test("quiet for more than 20 seconds is only reported; later G2 frames, a cue and manual speech are still accepted", async () => {
  const h = await boot({ language: "ko", storage: ready });
  try {
    assert.equal(h.opens(), 1);
    // The SDK acknowledgement means the request was accepted, not that audio arrives.
    assert.match(h.get("wake-status").textContent, /오디오 수신 대기/);
    assert.doesNotMatch(h.get("wake-status").textContent, /마이크 켜짐/);
    await h.fire(4000);
    // No frame yet is reported as unknown, on the phone and the G2 header, and nothing else changes.
    assert.match(h.get("wake-status").textContent, /G2 오디오 수신 확인 안 됨/);
    // G2 has room only for the short form, which still says the microphone is on.
    assert.equal(
      h.writes.filter((w) => w.containerID === 2).at(-1).content,
      "마이크 켜짐 · Hey dots · 아직 오디오 없음",
    );
    assert.equal(h.audio.length, 1, "quiet neither closes nor reopens the microphone");
    assert.equal(h.detectors.at(-1).disposed, false, "the detector keeps listening");
    assert.equal(h.timer(4000) ?? h.timer(6000), undefined, "an idle observation leaves no timer running");
    for (let i = 0; i < 9; i++) await h.fire(2500); // 22.5 seconds of polling with no frames
    assert.equal(h.audio.length, 1, "more than 20 seconds of quiet causes no microphone call");
    // The first real frame clears the unknown state and reaches the detector.
    await h.frame();
    assert.equal(h.detectors.at(-1).appended, 640);
    assert.match(h.get("wake-status").textContent, /마이크 켜짐/);
    assert.ok(h.timer(6000), "observation resumes after a frame");
    await h.fire(6000);
    assert.match(h.get("wake-status").textContent, /G2 오디오 수신 확인 안 됨/);
    assert.equal(h.audio.length, 1, "a pause in frames is still not a failure");
    // A cue after the quiet is accepted and opens a Soniox session.
    await h.frame();
    h.detectors.at(-1).event({ type: "wake" });
    await h.flush();
    assert.equal(h.sockets.length, 1);
    assert.match(h.get("wake-status").textContent, /Hey dots 감지됨/);
    // The user's OFF still closes promptly, with the cue's Soniox session.
    h.get("wake-enabled").checked = false;
    h.get("wake-enabled").onchange();
    await h.flush();
    assert.equal(h.last().open, false);
    assert.equal(h.sockets[0].closed, true);
    assert.equal(h.timer(4000) ?? h.timer(6000), undefined, "closing stops the observation");
    h.get("wake-enabled").checked = true;
    h.get("wake-enabled").onchange();
    await h.flush();
    // A manual capture that hears nothing for a while keeps recording, and speech after the quiet is sent.
    await h.event(EVENT.LONG_PRESS, "textEvent");
    assert.match(h.get("wake-status").textContent, /수동 녹음 오디오 수신 대기/);
    await h.fire(4000);
    assert.match(h.get("status").textContent, /녹음 중/);
    assert.match(h.get("wake-status").textContent, /수동 녹음 중 · G2 오디오 수신 확인 안 됨/);
    await h.frame();
    assert.match(h.get("wake-status").textContent, /마이크 켜짐 · 수동 녹음 중/);
    await h.event(EVENT.RELEASE, "textEvent");
    const socket = h.sockets.at(-1);
    assert.ok(
      socket.sent.some((data) => data instanceof Uint8Array),
      "the speech reached Soniox",
    );
    socket.reply({ tokens: [{ text: "조용한 뒤 질문", is_final: true }], finished: true });
    await h.flush();
    assert.equal(h.posts.length, 1, "the transcript is submitted");
    // Every microphone call came from an explicit action: start, OFF, ON, long press, release, then Hey dots again.
    assert.deepEqual(
      h.audio.map((a) => a.open),
      [true, false, true, false, true, false, true],
    );
    assertNoConcurrentOpen(h.audio);
  } finally {
    h.restore();
  }
});

test("a manual capture with no G2 frames runs to its 30-second cap and says no audio arrived, not malformed audio", async () => {
  const h = await boot({ language: "ko", storage: ready });
  try {
    await h.event(EVENT.LONG_PRESS, "textEvent");
    assert.match(h.get("status").textContent, /녹음 중/);
    await h.event(EVENT.RELEASE, "textEvent");
    assert.match(h.get("status").textContent, /오디오를 받지 못/);
    assert.doesNotMatch(h.get("status").textContent, /형식/);
    assert.equal(h.posts.length, 0, "nothing is submitted");
    // Quiet does not cut a capture short; the existing cap ends it.
    const before = h.audio.length;
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.fire(4000);
    assert.match(h.get("status").textContent, /녹음 중/);
    assert.deepEqual(
      h.audio.slice(before).map((a) => a.open),
      [false, true],
      "Hey dots closed for the capture, which stays open",
    );
    await h.fire(30000);
    assert.equal(h.audio.at(before + 2).open, false, "the 30-second cap closes the G2 microphone");
    assert.match(h.get("status").textContent, /오디오를 받지 못/);
    assert.ok(
      h.sockets.every((s) => s.closed),
      "the Soniox session is closed",
    );
    assertNoConcurrentOpen(h.audio);
  } finally {
    h.restore();
  }
});

test("a confirmed host exit while waiting for G2 audio closes the microphone and leaves no observation timer", async () => {
  const h = await boot({ storage: ready });
  try {
    assert.ok(h.timer(4000), "waiting for the first frame");
    await h.event(EVENT.SYSTEM_EXIT);
    assert.equal(h.last().open, false);
    assert.equal(h.timer(4000) ?? h.timer(6000), undefined);
    assert.equal(h.pollTimers(), 0);
  } finally {
    h.restore();
  }
});

test("an abnormal host exit closes the microphone and Soniox, stops polling, says why and never resumes", async () => {
  const h = await boot({ language: "ko", storage: ready });
  try {
    await h.frame();
    h.detectors.at(-1).event({ type: "wake" });
    await h.flush();
    assert.equal(h.sockets.length, 1, "the wake capture opened a Soniox session");
    assert.ok(h.timer(6000), "frames are being observed");
    await h.event(EVENT.ABNORMAL_EXIT);
    assert.equal(h.last().open, false, "the G2 microphone is closed");
    assert.equal(h.timer(4000) ?? h.timer(6000), undefined, "no observation timer outlives the exit");
    assert.equal(h.sockets[0].closed, true, "the Soniox session is closed");
    assert.equal(h.pollTimers(), 0);
    assert.match(h.get("status").textContent, /비정상/);
    const audio = h.audio.length;
    await h.event(EVENT.ENTER);
    h.listeners.get("pageshow")();
    await h.event(EVENT.LONG_PRESS, "textEvent");
    assert.equal(h.audio.length, audio, "nothing reopens after a terminal exit");
    assert.equal(h.pollTimers(), 0);
  } finally {
    h.restore();
  }
});

test("a send in flight across a G2 foreground exit keeps the typed text, and resume respects the draft", async () => {
  const pending = [];
  const h = await boot({
    language: "ko",
    storage: ready,
    fetch: (_url, init) => {
      if (init?.method !== "POST")
        return Promise.resolve(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
      return new Promise((_resolve, reject) => {
        pending.push(init);
        init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    },
  });
  try {
    h.get("text").value = "내일 일정 알려줘";
    h.get("text").oninput();
    await h.flush();
    assert.equal(h.last().open, false, "a draft closes Hey dots");
    h.get("send").onclick();
    await h.flush();
    assert.equal(pending.length, 1);
    await h.event(EVENT.LEAVE);
    assert.equal(pending[0].signal.aborted, true, "the in-flight submission is aborted");
    assert.equal(h.get("text").value, "내일 일정 알려줘", "the typed text stays");
    assert.match(h.get("status").textContent, /남아 있습니다/);
    const opens = h.opens();
    await h.event(EVENT.ENTER);
    assert.equal(h.opens(), opens, "resume keeps Hey dots closed while the draft is pending");
    assert.match(h.get("wake-status").textContent, /작성 중인 내용/);
  } finally {
    h.restore();
  }
});

/** A relay fake whose snapshot, revision and submission answers the test changes between polls. */
function relay(state) {
  state.posts = [];
  return (_url, init) => {
    if (init?.method === "POST") {
      state.posts.push(JSON.parse(init.body));
      return state.post ? state.post(init) : Promise.resolve(Response.json({ status: "stored" }));
    }
    const body = { messages: state.messages };
    if (state.revision !== undefined) body.conversation_revision = state.revision;
    return Promise.resolve(Response.json(body));
  };
}
const msg = (id, text) => ({ message_id: id, text, createdAt: "2026-10-23T00:00:00Z" });
const bodyWrites = (h) => h.writes.filter((w) => w.containerID === 1).map((w) => w.content);
const headerWrites = (h) => h.writes.filter((w) => w.containerID === 2).map((w) => w.content);

test("an owner deletion clears old replies on the phone and G2, keeps the draft, rejects older snapshots and shows new replies", async () => {
  const server = { revision: 3, messages: [msg("old-1", "삭제 전 답변 하나"), msg("old-2", "삭제 전 답변 둘")] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    assert.equal(h.get("reply").textContent, "삭제 전 답변 둘");
    assert.equal(bodyWrites(h).at(-1), "삭제 전 답변 둘");
    h.get("prev-message").onclick();
    assert.equal(h.get("reply").textContent, "삭제 전 답변 하나", "the reader moved back");
    h.get("text").value = "삭제 후에도 남을 초안";
    h.get("text").oninput();
    await h.flush();
    const audio = h.audio.length;
    const writesBefore = h.storageWrites.length;
    // Same revision with a capped batch that omits an ID is not a deletion.
    server.messages = [msg("old-2", "삭제 전 답변 둘")];
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "1 / 2개 메시지");
    // The owner deleted the conversation.
    server.revision = 4;
    server.messages = [];
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /대화 기록이 삭제/);
    assert.match(h.get("status").textContent, /대화 기록이 삭제/);
    assert.match(bodyWrites(h).at(-1), /대화 기록이 삭제/, "G2 no longer shows the deleted reply");
    assert.doesNotMatch(headerWrites(h).at(-1), /^\d+\/\d+/, "no stale position in the G2 header");
    assert.equal(h.get("message-position").textContent, "아직 받은 메시지가 없습니다.");
    assert.equal(h.get("prev-message").disabled, true);
    assert.equal(h.get("next-message").disabled, true);
    assert.equal(h.get("text").value, "삭제 후에도 남을 초안", "unsent typed text stays");
    assert.equal(h.storageWrites.length, writesBefore, "pairing, key and preferences are not touched");
    assert.equal(h.audio.length, audio, "the microphone is neither opened nor closed by a deletion");
    // A snapshot read before the deletion cannot bring the replies back.
    server.revision = 3;
    server.messages = [msg("old-1", "삭제 전 답변 하나"), msg("old-2", "삭제 전 답변 둘")];
    const bodies = bodyWrites(h).length;
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /대화 기록이 삭제/);
    assert.equal(h.get("message-position").textContent, "아직 받은 메시지가 없습니다.");
    assert.equal(bodyWrites(h).length, bodies, "the stale snapshot writes nothing to G2");
    // A reply written after the deletion is shown and followed as usual.
    server.revision = 4;
    server.messages = [msg("new-1", "삭제 후 새 답변")];
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "삭제 후 새 답변");
    assert.equal(bodyWrites(h).at(-1), "삭제 후 새 답변");
    assert.match(headerWrites(h).at(-1), /^1\/1/);
    // Once a revision is known, a response without one is dropped whole, and the baseline still refuses older ones.
    server.revision = undefined;
    server.messages = [msg("old-1", "삭제 전 답변 하나"), msg("new-1", "삭제 후 새 답변")];
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "1 / 1개 메시지");
    server.revision = 3;
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "1 / 1개 메시지");
    assert.equal(h.get("text").value, "삭제 후에도 남을 초안");
  } finally {
    h.restore();
  }
});

test("a submission in flight across a deletion neither redisplays old history nor claims a waiting state, and is not resent", async () => {
  let settle;
  const server = {
    revision: 1,
    messages: [msg("old-1", "삭제될 답변")],
    post: () => new Promise((resolve) => (settle = resolve)),
  };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    h.get("text").value = "삭제 직전 질문";
    h.get("text").oninput();
    h.get("send").onclick();
    await h.flush();
    assert.equal(server.posts.length, 1);
    server.revision = 2;
    server.messages = [];
    await h.fire(2500);
    assert.match(bodyWrites(h).at(-1), /대화 기록이 삭제/);
    settle(Response.json({ status: "accepted" }));
    await h.flush();
    assert.match(h.get("status").textContent, /지워졌을 수 있습니다/);
    assert.match(h.get("reply").textContent, /대화 기록이 삭제/, "the old reply is not restored");
    assert.match(bodyWrites(h).at(-1), /대화 기록이 삭제/, "no waiting notice replaces the deletion notice");
    assert.ok(
      !bodyWrites(h)
        .slice(-1)
        .some((b) => b.includes("삭제될 답변")),
    );
    assert.equal(h.get("text").value, "", "the relay accepted the text");
    await h.fire(2500);
    assert.equal(server.posts.length, 1, "nothing is resent");
  } finally {
    h.restore();
  }
});

test("a 410 for a deleted utterance ID is said plainly, never replayed, and a deliberate resend uses a new ID", async () => {
  const server = {
    revision: 1,
    messages: [],
    post: () => Promise.resolve(Response.json({ error: "Utterance was deleted" }, { status: 410 })),
  };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    h.get("text").value = "지워진 질문";
    h.get("text").oninput();
    h.get("send").onclick();
    await h.flush();
    assert.match(h.get("status").textContent, /서버가 이 질문을 받지 않았습니다/);
    assert.match(h.get("status").textContent, /자동으로 다시 보내지 않으며/);
    assert.equal(h.get("text").value, "지워진 질문", "the typed text stays");
    await h.fire(2500);
    await h.fire(2500);
    assert.equal(server.posts.length, 1, "no automatic replay");
    server.post = undefined;
    h.get("send").onclick();
    await h.flush();
    assert.equal(server.posts.length, 2);
    assert.equal(server.posts[1].text, "지워진 질문");
    assert.notEqual(server.posts[1].id, server.posts[0].id, "the resend is a new utterance");
    assert.equal(h.get("text").value, "");
    // An automatically sent transcript refused with 410 is kept in the field under a fresh ID as well.
    server.post = () => Promise.resolve(Response.json({ error: "Utterance expired" }, { status: 410 }));
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.frame();
    await h.event(EVENT.RELEASE, "textEvent");
    h.sockets.at(-1).reply({ tokens: [{ text: "만료된 음성 질문", is_final: true }], finished: true });
    await h.flush();
    assert.equal(server.posts.length, 3);
    assert.equal(h.get("text").value, "만료된 음성 질문");
    assert.match(h.get("status").textContent, /서버가 이 질문을 받지 않았습니다/);
    await h.fire(2500);
    assert.equal(server.posts.length, 3, "the voice utterance is not replayed");
    server.post = undefined;
    h.get("send").onclick();
    await h.flush();
    assert.equal(server.posts.length, 4);
    assert.notEqual(server.posts[3].id, server.posts[2].id);
    assertNoConcurrentOpen(h.audio);
  } finally {
    h.restore();
  }
});

test("replies past the relay retention cutoff leave the phone and G2, and an older cutoff cannot bring them back", async () => {
  const day = (d) => `2026-10-${String(d).padStart(2, "0")}T00:00:00.000Z`;
  const server = {
    revision: 1,
    retention: day(1),
    messages: [
      { message_id: "m-2", text: "열흘 전 답변", createdAt: day(2) },
      { message_id: "m-legacy", text: "시각 없는 답변", createdAt: "" },
      { message_id: "m-5", text: "닷새 전 답변", createdAt: day(5) },
    ],
  };
  const fetch = relay(server);
  const h = await boot({
    language: "ko",
    storage: ready,
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (init?.method === "POST") return response;
      return Response.json({ ...(await response.json()), retention_cutoff: server.retention });
    },
  });
  try {
    h.get("prev-message").onclick();
    h.get("prev-message").onclick();
    assert.equal(h.get("reply").textContent, "열흘 전 답변", "the reader is on the oldest reply");
    h.get("text").value = "보관 만료와 무관한 초안";
    h.get("text").oninput();
    await h.flush();
    // The relay no longer returns the expired reply, and the companion drops its cached copy.
    server.retention = day(3);
    server.messages = server.messages.slice(1);
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "1 / 2개 메시지");
    assert.equal(
      h.get("reply").textContent,
      "시각 없는 답변",
      "an unreadable timestamp is kept and becomes the reader",
    );
    assert.equal(bodyWrites(h).at(-1), "시각 없는 답변", "G2 no longer shows the expired reply");
    assert.match(h.get("status").textContent, /보관 기간이 지난 답변/);
    // A response carrying an older cutoff and the expired reply cannot restore it.
    server.retention = day(1);
    server.messages = [{ message_id: "m-2", text: "열흘 전 답변", createdAt: day(2) }, ...server.messages];
    const bodies = bodyWrites(h).length;
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "1 / 2개 메시지");
    assert.ok(!bodyWrites(h).slice(bodies).includes("열흘 전 답변"));
    // A reader on a newer reply that expires later moves to the oldest reply still kept.
    h.get("next-message").onclick();
    assert.equal(h.get("reply").textContent, "닷새 전 답변");
    server.retention = day(6);
    server.messages = [{ message_id: "m-legacy", text: "시각 없는 답변", createdAt: "" }];
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "시각 없는 답변");
    assert.equal(h.get("text").value, "보관 만료와 무관한 초안", "unsent typed text stays");
  } finally {
    h.restore();
  }
});

test("when the only reply on screen expires, the phone and G2 say so instead of keeping it", async () => {
  const server = {
    revision: 1,
    messages: [{ message_id: "m-1", text: "곧 만료될 답변", createdAt: "2026-09-25T00:00:00.000Z" }],
  };
  let retention = "2026-09-24T00:00:00.000Z";
  const fetch = relay(server);
  const h = await boot({
    language: "ko",
    storage: ready,
    fetch: async (url, init) =>
      Response.json({ ...(await (await fetch(url, init)).json()), retention_cutoff: retention }),
  });
  try {
    assert.equal(bodyWrites(h).at(-1), "곧 만료될 답변");
    retention = "2026-09-25T00:00:00.000Z";
    server.messages = [];
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /보관 기간이 지난 답변/);
    assert.match(bodyWrites(h).at(-1), /보관 기간이 지난 답변/);
    assert.equal(h.get("message-position").textContent, "아직 받은 메시지가 없습니다.");
  } finally {
    h.restore();
  }
});

test("a reply expiring while G2 shows a waiting notice leaves the phone, and the notice stays on G2", async () => {
  const server = {
    revision: 1,
    messages: [{ message_id: "m-1", text: "대기 중 만료될 답변", createdAt: "2026-09-25T00:00:00.000Z" }],
  };
  let retention = "2026-09-24T00:00:00.000Z";
  const fetch = relay(server);
  const h = await boot({
    language: "ko",
    storage: ready,
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (init?.method === "POST") return response;
      return Response.json({ ...(await response.json()), retention_cutoff: retention });
    },
  });
  try {
    assert.equal(h.get("reply").textContent, "대기 중 만료될 답변");
    h.get("text").value = "새 질문";
    h.get("text").oninput();
    h.get("send").onclick();
    await h.flush();
    const notice = bodyWrites(h).at(-1);
    assert.match(notice, /서버에 저장됨/, "G2 waits for the answer to the new question");
    h.get("text").value = "만료와 무관한 초안";
    h.get("text").oninput();
    await h.flush();
    const bodies = bodyWrites(h).length;
    retention = "2026-09-25T00:00:00.000Z";
    server.messages = [];
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /보관 기간이 지난 답변/, "the phone no longer shows the expired reply");
    assert.deepEqual(bodyWrites(h).slice(bodies), [], "the waiting notice is not rewritten");
    assert.equal(bodyWrites(h).at(-1), notice);
    assert.equal(h.get("message-position").textContent, "아직 받은 메시지가 없습니다.");
    assert.equal(h.get("text").value, "만료와 무관한 초안", "unsent typed text stays");
    // An older cutoff cannot bring the reply back to the phone.
    retention = "2026-09-24T00:00:00.000Z";
    server.messages = [{ message_id: "m-1", text: "대기 중 만료될 답변", createdAt: "2026-09-25T00:00:00.000Z" }];
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /보관 기간이 지난 답변/);
    assert.ok(!bodyWrites(h).includes("대기 중 만료될 답변", bodies));
  } finally {
    h.restore();
  }
});

test("expiry alone is not a reply: a waiting notice stays on G2 while the phone moves to a kept reply", async () => {
  const day = (d) => `2026-10-${String(d).padStart(2, "0")}T00:00:00.000Z`;
  const server = {
    revision: 1,
    messages: [
      { message_id: "m-2", text: "먼저 만료될 답변", createdAt: day(2) },
      { message_id: "m-5", text: "남을 답변", createdAt: day(5) },
    ],
  };
  let retention = day(1);
  const fetch = relay(server);
  const h = await boot({
    language: "ko",
    storage: ready,
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (init?.method === "POST") return response;
      return Response.json({ ...(await response.json()), retention_cutoff: retention });
    },
  });
  try {
    h.get("prev-message").onclick();
    assert.equal(h.get("reply").textContent, "먼저 만료될 답변");
    h.get("text").value = "새 질문";
    h.get("text").oninput();
    h.get("send").onclick();
    await h.flush();
    const notice = bodyWrites(h).at(-1);
    assert.match(notice, /서버에 저장됨/);
    const bodies = bodyWrites(h).length;
    retention = day(3);
    server.messages = server.messages.slice(1);
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "남을 답변");
    assert.deepEqual(bodyWrites(h).slice(bodies), [], "the waiting notice is not replaced");
    assert.doesNotMatch(h.get("status").textContent, /답변 수신/, "no reply is claimed");
    // The answer that does arrive still replaces the waiting notice; the reader was on the newest kept reply.
    server.messages = [...server.messages, { message_id: "m-9", text: "새 질문의 답변", createdAt: day(9) }];
    await h.fire(2500);
    assert.equal(bodyWrites(h).at(-1), "새 질문의 답변");
    assert.equal(h.get("reply").textContent, "새 질문의 답변");
    assert.match(h.get("status").textContent, /답변 수신/);
  } finally {
    h.restore();
  }
});

test("a reply expiring during a capture moves the phone to a kept reply while the capture notice stays on G2", async () => {
  const day = (d) => `2026-10-${String(d).padStart(2, "0")}T00:00:00.000Z`;
  const server = {
    revision: 1,
    messages: [
      { message_id: "m-2", text: "먼저 만료될 답변", createdAt: day(2) },
      { message_id: "m-5", text: "남을 답변", createdAt: day(5) },
    ],
  };
  let retention = day(1);
  const fetch = relay(server);
  const h = await boot({
    language: "ko",
    storage: ready,
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (init?.method === "POST") return response;
      return Response.json({ ...(await response.json()), retention_cutoff: retention });
    },
  });
  try {
    h.get("prev-message").onclick();
    assert.equal(h.get("reply").textContent, "먼저 만료될 답변");
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.frame();
    assert.match(h.get("status").textContent, /녹음 중/);
    const notice = bodyWrites(h).at(-1);
    assert.match(notice, /녹음 중/);
    const bodies = bodyWrites(h).length;
    const audio = h.audio.length;
    retention = day(3);
    server.messages = server.messages.slice(1);
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "남을 답변", "the phone moves to the reply still kept");
    assert.equal(h.get("message-position").textContent, "1 / 1개 메시지");
    assert.deepEqual(bodyWrites(h).slice(bodies), [], "the capture notice is not replaced");
    assert.equal(h.audio.length, audio, "the microphone is left alone");
    assert.match(h.get("wake-status").textContent, /수동 녹음 중/);
  } finally {
    h.restore();
  }
});

test("replies cached from a legacy relay are cleared when the upgraded relay first reports a deletion", async () => {
  const server = { messages: [msg("legacy-1", "업그레이드 전 답변")] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    assert.equal(h.get("reply").textContent, "업그레이드 전 답변");
    h.get("text").value = "업그레이드 후에도 남을 초안";
    h.get("text").oninput();
    await h.flush();
    const audio = h.audio.length;
    const writesBefore = h.storageWrites.length;
    // The owner deleted the conversation while the relay was being upgraded; the first revision is above zero.
    server.revision = 1;
    server.messages = [];
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /대화 기록이 삭제/);
    assert.match(bodyWrites(h).at(-1), /대화 기록이 삭제/, "G2 no longer shows the legacy reply");
    assert.equal(h.get("message-position").textContent, "아직 받은 메시지가 없습니다.");
    assert.equal(h.get("text").value, "업그레이드 후에도 남을 초안");
    assert.equal(h.storageWrites.length, writesBefore);
    assert.equal(h.audio.length, audio);
  } finally {
    h.restore();
  }
});

test("a first revision of zero keeps replies cached from a legacy relay", async () => {
  const server = { messages: [msg("legacy-1", "업그레이드 전 답변")] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    server.revision = 0;
    server.messages = [msg("legacy-1", "업그레이드 전 답변"), msg("new-1", "업그레이드 후 답변")];
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "2 / 2개 메시지");
    assert.equal(h.get("reply").textContent, "업그레이드 후 답변");
    assert.doesNotMatch(h.get("status").textContent, /삭제/, "no deletion is claimed");
  } finally {
    h.restore();
  }
});

test("after a deletion, a response with a missing or invalid revision never brings old replies back", async () => {
  const server = { revision: 1, messages: [msg("old-1", "삭제 전 답변")] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    server.revision = 2;
    server.messages = [];
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /대화 기록이 삭제/);
    const bodies = bodyWrites(h).length;
    for (const revision of [undefined, "3", -1, 2.5, null]) {
      server.revision = revision;
      server.messages = [msg("old-1", "삭제 전 답변")];
      await h.fire(2500);
      assert.equal(h.get("message-position").textContent, "아직 받은 메시지가 없습니다.", `revision ${revision}`);
      assert.match(h.get("reply").textContent, /대화 기록이 삭제/);
      assert.match(h.get("status").textContent, /표시하지 않았습니다/, "the dropped response is reported");
    }
    assert.equal(bodyWrites(h).length, bodies, "nothing old is written to G2");
    server.revision = 2;
    server.messages = [msg("new-1", "삭제 후 새 답변")];
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "삭제 후 새 답변");
  } finally {
    h.restore();
  }
});

test("a submission in flight when the upgraded relay first reports a deletion claims no waiting state", async () => {
  for (const messages of [[msg("legacy-1", "업그레이드 전 답변")], []]) {
    let settle;
    const server = { messages, post: () => new Promise((resolve) => (settle = resolve)) };
    const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
    try {
      h.get("text").value = "업그레이드 중 질문";
      h.get("text").oninput();
      h.get("send").onclick();
      await h.flush();
      assert.equal(server.posts.length, 1);
      server.revision = 3;
      server.messages = [];
      await h.fire(2500);
      const bodies = bodyWrites(h).length;
      settle(Response.json({ status: "accepted" }));
      await h.flush();
      assert.match(h.get("status").textContent, /지워졌을 수 있습니다/);
      assert.equal(bodyWrites(h).length, bodies, "no waiting notice and no old reply reach G2");
      assert.doesNotMatch(h.get("reply").textContent, /업그레이드 전 답변/);
      await h.fire(2500);
      assert.equal(server.posts.length, 1, "nothing is resent");
    } finally {
      h.restore();
    }
  }
});

test("a relay that never reports a revision keeps the append-only behavior", async () => {
  const server = { messages: [msg("a", "첫 답변")], post: undefined };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    server.messages = [msg("b", "둘째 답변")];
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "2 / 2개 메시지");
    assert.equal(h.get("reply").textContent, "둘째 답변");
    server.messages = [];
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "2 / 2개 메시지", "an empty batch is not a deletion");
    h.get("text").value = "레거시 질문";
    h.get("text").oninput();
    h.get("send").onclick();
    await h.flush();
    assert.equal(server.posts.length, 1);
    assert.equal(h.get("text").value, "");
    server.messages = [msg("c", "셋째 답변")];
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "셋째 답변");
    assert.doesNotMatch(h.get("status").textContent, /삭제|표시하지 않았습니다/);
  } finally {
    h.restore();
  }
});

const LIVE = "실시간 인식 (미확정)";
const FINISHING = "전사 마무리 중 · 미확정 · 아직 전송 전";
const partial = (socket, ...tokens) =>
  socket.reply({ tokens: tokens.map(([text, is_final = false]) => ({ text, is_final })) });
const bodies = (h) => h.writes.filter((w) => w.containerID === 1).map((w) => w.content);
/** Records every text the phone display status (a polite live region) is set to. */
function announcements(h) {
  const display = h.get("display");
  const said = [];
  let text = display.textContent;
  Object.defineProperty(display, "textContent", {
    get: () => text,
    set: (value) => {
      text = value;
      said.push(value);
    },
  });
  return said;
}

test("manual hold shows Soniox running text on G2 as unconfirmed, paced by acknowledgements, and submits only the final", async () => {
  const held = [];
  let hold = false;
  const h = await boot({
    language: "ko",
    storage: ready,
    write: (update) => (hold && update.containerID === 1 ? new Promise((resolve) => held.push(resolve)) : true),
  });
  try {
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.frame();
    const socket = h.sockets.at(-1);
    assert.equal(
      bodies(h).at(-1),
      "녹음 중 · 손을 떼면 전사 후 전송합니다.",
      "the instruction shows until speech is heard",
    );
    const said = announcements(h);
    partial(socket, ["내일"]);
    await h.flush();
    assert.equal(bodies(h).at(-1), `${LIVE}\n내일`);
    assert.equal(h.get("partial").textContent, "실시간 인식 (미확정): 내일", "the phone keeps its own running text");
    // A slow G2 acknowledgement: partials arriving meanwhile are coalesced into one write of the newest text.
    hold = true;
    partial(socket, ["내일 ", true], ["일정", false]);
    await h.flush();
    const inFlight = bodies(h).length;
    for (const text of ["일정 알", "일정 알려", "일정 알려줘"]) {
      partial(socket, [text]);
      await h.flush();
    }
    assert.equal(bodies(h).length, inFlight, "nothing more is written while one update is unacknowledged");
    hold = false;
    held.shift()(true);
    await h.flush();
    assert.equal(bodies(h).length, inFlight + 1, "one write follows the acknowledgement");
    assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정 알려줘`, "and it carries the newest running text");
    assert.deepEqual(said, ["G2에 실시간 인식(미확정) 표시 중"], "the live region is not re-announced per partial");
    assert.equal(h.posts.length, 0, "running text is never submitted");
    // Release keeps what was heard under a finishing label until Soniox finishes.
    await h.event(EVENT.RELEASE, "textEvent");
    assert.equal(bodies(h).at(-1), `${FINISHING}\n내일 일정 알려줘`);
    partial(socket, ["일정 알려줘요"]);
    await h.flush();
    assert.equal(bodies(h).at(-1), `${FINISHING}\n내일 일정 알려줘요`);
    socket.reply({ tokens: [{ text: "일정 알려줘요", is_final: true }], finished: true });
    await h.flush();
    assert.equal(h.posts.length, 1, "exactly one submission");
    assert.equal(JSON.parse(h.posts[0].body).text, "내일 일정 알려줘요", "only the final transcript is sent");
    assert.match(bodies(h).at(-1), /^서버에 저장됨/, "the submission notice replaces the running text");
    assert.equal(h.get("partial").hidden, true);
  } finally {
    h.restore();
  }
});

test("a reply arriving during Hey dots speech waits behind the running text and is shown once the capture is submitted", async () => {
  const messages = [];
  const h = await boot({ language: "ko", storage: ready, messages });
  try {
    await h.frame();
    const detector = h.detectors.at(-1);
    detector.event({ type: "wake" });
    await h.flush();
    assert.equal(bodies(h).at(-1), "Hey dots 감지됨 · 질문을 말하세요.");
    detector.event({ type: "audio", pcm: new Uint8Array(640) });
    await h.flush();
    const socket = h.sockets.at(-1);
    partial(socket, ["오늘 날씨"]);
    await h.flush();
    assert.equal(bodies(h).at(-1), `${LIVE}\n오늘 날씨`);
    messages.push({ message_id: "earlier", text: "이전 질문의 답변", createdAt: "2026-10-24T00:00:00Z" });
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "이전 질문의 답변", "the phone shows the reply at once");
    assert.match(h.get("status").textContent, /전송 후 표시/);
    assert.equal(bodies(h).at(-1), `${LIVE}\n오늘 날씨`, "the reply does not take the G2 body from the speaker");
    partial(socket, ["오늘 날씨 어때"]);
    await h.flush();
    assert.equal(bodies(h).at(-1), `${LIVE}\n오늘 날씨 어때`, "running text keeps updating");
    detector.event({ type: "clip", wav: new Uint8Array(684), seconds: 1 });
    await h.flush();
    assert.equal(bodies(h).at(-1), `${FINISHING}\n오늘 날씨 어때`);
    socket.reply({ tokens: [{ text: "오늘 날씨 어때", is_final: true }], finished: true });
    await h.flush();
    assert.equal(h.posts.length, 1);
    assert.equal(JSON.parse(h.posts[0].body).text, "오늘 날씨 어때");
    assert.equal(bodies(h).at(-1), "이전 질문의 답변", "the waiting reply is shown after submission");
    assert.match(h.get("status").textContent, /최신 답변/);
  } finally {
    h.restore();
  }
});

test("moving to a message ends the G2 running text, and finishing does not bring it back", async () => {
  const h = await boot({
    language: "ko",
    storage: ready,
    messages: [
      { message_id: "a", text: "첫 답변", createdAt: "2026-10-24T00:00:00Z" },
      { message_id: "b", text: "둘째 답변", createdAt: "2026-10-24T00:00:01Z" },
    ],
  });
  try {
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.frame();
    const socket = h.sockets.at(-1);
    partial(socket, ["질문"]);
    await h.flush();
    assert.equal(bodies(h).at(-1), `${LIVE}\n질문`);
    h.get("prev-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "첫 답변");
    const after = bodies(h).length;
    partial(socket, ["질문 하나"]);
    await h.flush();
    assert.equal(bodies(h).length, after, "running text no longer writes over the chosen message");
    await h.event(EVENT.RELEASE, "textEvent");
    partial(socket, ["질문 하나요"]);
    await h.flush();
    assert.equal(bodies(h).at(-1), "음성 전사 마무리 중 · 아직 전송 전", "the finishing notice stays plain");
    assert.ok(
      bodies(h)
        .slice(after)
        .every((body) => !body.includes("미확정")),
    );
    socket.reply({ tokens: [{ text: "질문 하나요", is_final: true }], finished: true });
    await h.flush();
    assert.equal(h.posts.length, 1);
  } finally {
    h.restore();
  }
});

test("late running text after a pause, a new cue, Hey dots off or a host exit never reaches G2", async () => {
  const late = (handler, text) => handler({ data: JSON.stringify({ tokens: [{ text, is_final: false }] }) });
  const paused = await boot({ language: "ko", storage: ready });
  try {
    await paused.event(EVENT.LONG_PRESS, "textEvent");
    await paused.frame();
    const socket = paused.sockets.at(-1);
    const handler = socket.onmessage;
    partial(socket, ["멈추기 전"]);
    await paused.flush();
    await paused.event(EVENT.LEAVE);
    const after = bodies(paused).length;
    late(handler, "멈춘 뒤");
    await paused.flush();
    await paused.event(EVENT.ENTER);
    assert.ok(
      bodies(paused)
        .slice(after)
        .every((body) => !body.includes("미확정")),
      "no unconfirmed text after cancel",
    );
    assert.match(bodies(paused).at(-1), /음성 입력을 멈췄습니다/, "resume says the capture stopped");
    assert.equal(paused.posts.length, 0);
  } finally {
    paused.restore();
  }
  const recue = await boot({ language: "ko", storage: ready });
  try {
    await recue.frame();
    const detector = recue.detectors.at(-1);
    detector.event({ type: "wake" });
    await recue.flush();
    detector.event({ type: "audio", pcm: new Uint8Array(640) });
    await recue.flush();
    const first = recue.sockets.at(-1);
    const handler = first.onmessage;
    partial(first, ["첫 신호"]);
    await recue.flush();
    detector.event({ type: "wake" });
    await recue.flush();
    assert.equal(bodies(recue).at(-1), "Hey dots 감지됨 · 질문을 말하세요.", "a new cue starts from its instruction");
    late(handler, "첫 신호 늦게");
    await recue.flush();
    assert.equal(bodies(recue).at(-1), "Hey dots 감지됨 · 질문을 말하세요.", "the withdrawn session cannot write");
  } finally {
    recue.restore();
  }
  const off = await boot({ language: "ko", storage: ready });
  try {
    await off.frame();
    const detector = off.detectors.at(-1);
    detector.event({ type: "wake" });
    await off.flush();
    detector.event({ type: "audio", pcm: new Uint8Array(640) });
    await off.flush();
    const socket = off.sockets.at(-1);
    const handler = socket.onmessage;
    partial(socket, ["취소될 말"]);
    await off.flush();
    assert.equal(bodies(off).at(-1), `${LIVE}\n취소될 말`);
    off.get("wake-enabled").checked = false;
    off.get("wake-enabled").onchange();
    await off.flush();
    assert.equal(socket.closed, true);
    assert.match(bodies(off).at(-1), /^음성 입력을 멈췄습니다/, "a cancelled capture drops its unconfirmed text");
    const stopped = bodies(off).length;
    late(handler, "취소된 뒤");
    await off.flush();
    assert.equal(bodies(off).length, stopped);
    assert.equal(off.posts.length, 0);
  } finally {
    off.restore();
  }
  const exited = await boot({ language: "ko", storage: ready });
  try {
    await exited.event(EVENT.LONG_PRESS, "textEvent");
    await exited.frame();
    const handler = exited.sockets.at(-1).onmessage;
    await exited.event(EVENT.SYSTEM_EXIT);
    const writes = exited.writes.length;
    late(handler, "종료 뒤");
    await exited.flush();
    assert.equal(exited.writes.length, writes, "nothing is written after a host exit");
  } finally {
    exited.restore();
  }
});

test("long Korean running text is shown whole up to the update limit, then keeps its newest part", async () => {
  const h = await boot({ language: "ko", storage: ready });
  try {
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.frame();
    const socket = h.sockets.at(-1);
    const whole = "가나다라 ".repeat(395);
    partial(socket, [whole]);
    await h.flush();
    assert.equal(bodies(h).at(-1), `${LIVE}\n${whole.trim()}`, "1,974 units stay whole: no pagination");
    const over = "앞".repeat(1500) + "😀".repeat(600) + "끝";
    partial(socket, [over]);
    await h.flush();
    const body = bodies(h).at(-1);
    assert.ok(body.length <= 2000, "within the SDK's 2,000-unit update limit");
    assert.ok(body.startsWith(`${LIVE}\n…`));
    assert.ok(body.endsWith("😀끝"));
    assert.equal(body.isWellFormed(), true);
    const update = h.writes.findLast((w) => w.containerID === 1);
    assert.equal(update.contentLength, update.content.length);
  } finally {
    h.restore();
  }
});

/** A Hey dots capture with running text on G2; returns the detector and its Soniox socket. */
async function wakeCapture(h, text = "오늘 날씨") {
  await h.frame();
  const detector = h.detectors.at(-1);
  detector.event({ type: "wake" });
  await h.flush();
  detector.event({ type: "audio", pcm: new Uint8Array(640) });
  await h.flush();
  const socket = h.sockets.at(-1);
  partial(socket, [text]);
  await h.flush();
  assert.equal(bodies(h).at(-1), `${LIVE}\n${text}`);
  return { detector, socket };
}
const headers = (h) => h.writes.filter((w) => w.containerID === 2).map((w) => w.content);
const turnOffWake = async (h) => {
  h.get("wake-enabled").checked = false;
  h.get("wake-enabled").onchange();
  await h.flush();
};

test("a single reply deferred behind Hey dots running text comes back when Hey dots is turned off", async () => {
  const messages = [];
  const h = await boot({ language: "ko", storage: ready, messages });
  try {
    const { socket } = await wakeCapture(h);
    messages.push({ message_id: "only", text: "하나뿐인 답변", createdAt: "2026-10-24T00:00:00Z" });
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), `${LIVE}\n오늘 날씨`, "the reply waits behind the running text");
    assert.equal(h.get("prev-message").disabled, true);
    assert.equal(h.get("next-message").disabled, true, "with one reply neither message button can reach it");
    // A G2 boundary gesture has no adjacent message to move to either.
    h.onHostEvent({ textEvent: { eventType: EVENT.SCROLL_TOP } });
    await h.flush();
    assert.equal(bodies(h).at(-1), `${LIVE}\n오늘 날씨`);
    const handler = socket.onmessage;
    await turnOffWake(h);
    assert.equal(socket.closed, true);
    assert.equal(bodies(h).at(-1), "하나뿐인 답변", "the deferred reply takes the body instead of the instruction");
    assert.match(headers(h).at(-1), /^1\/1/);
    assert.match(h.get("status").textContent, /최신 답변/);
    const after = bodies(h).length;
    handler({ data: JSON.stringify({ tokens: [{ text: "늦은 말", is_final: false }] }) });
    await h.fire(2500);
    assert.equal(bodies(h).length, after, "late running text and later polls leave the reply alone");
    assert.equal(h.posts.length, 0);
  } finally {
    h.restore();
  }
});

test("cancelling a capture with no new reply says it stopped; a cue with nothing heard yet does too", async () => {
  const h = await boot({
    language: "ko",
    storage: ready,
    messages: [{ message_id: "old", text: "예전 답변", createdAt: "2026-10-24T00:00:00Z" }],
  });
  try {
    await h.flush();
    await wakeCapture(h);
    await turnOffWake(h);
    assert.match(bodies(h).at(-1), /^음성 입력을 멈췄습니다/, "neither the stale instruction nor the running text");
    assert.ok(!bodies(h).at(-1).includes("미확정"));
  } finally {
    h.restore();
  }
  const quiet = await boot({ language: "ko", storage: ready });
  try {
    await quiet.frame();
    quiet.detectors.at(-1).event({ type: "wake" });
    await quiet.flush();
    assert.equal(bodies(quiet).at(-1), "Hey dots 감지됨 · 질문을 말하세요.");
    await turnOffWake(quiet);
    assert.match(bodies(quiet).at(-1), /^음성 입력을 멈췄습니다/, "the cue instruction does not outlive Hey dots");
  } finally {
    quiet.restore();
  }
});

test("a deferred reply does not take back a message the user moved to, and survives a late acknowledgement", async () => {
  const messages = [{ message_id: "a", text: "첫 답변", createdAt: "2026-10-24T00:00:00Z" }];
  const moved = await boot({ language: "ko", storage: ready, messages });
  try {
    await moved.flush();
    await wakeCapture(moved);
    messages.push({ message_id: "b", text: "새 답변", createdAt: "2026-10-24T00:00:01Z" });
    await moved.fire(2500);
    moved.get("prev-message").onclick();
    await moved.flush();
    assert.equal(bodies(moved).at(-1), "첫 답변", "the user chose an earlier message");
    const after = bodies(moved).length;
    await turnOffWake(moved);
    assert.equal(bodies(moved).length, after, "cancelling leaves the chosen message in place");
  } finally {
    moved.restore();
  }
  const held = [];
  let hold = false;
  const replies = [];
  const late = await boot({
    language: "ko",
    storage: ready,
    messages: replies,
    write: (update) => (hold && update.containerID === 1 ? new Promise((resolve) => held.push(resolve)) : true),
  });
  try {
    const { socket } = await wakeCapture(late);
    hold = true;
    partial(socket, ["오늘 날씨 어때"]);
    await late.flush();
    assert.equal(held.length, 1, "a running-text write is unacknowledged");
    replies.push({ message_id: "r", text: "늦게 온 답변", createdAt: "2026-10-24T00:00:00Z" });
    await late.fire(2500);
    await turnOffWake(late);
    hold = false;
    held.shift()(true);
    await late.flush();
    assert.equal(bodies(late).at(-1), "늦게 온 답변", "the reply follows the late acknowledgement");
    assert.equal(bodies(late).filter((body) => body === "늦게 온 답변").length, 1);
  } finally {
    late.restore();
  }
  const finishing = [];
  const off = await boot({ language: "ko", storage: ready, messages: finishing });
  try {
    const { detector } = await wakeCapture(off);
    finishing.push({ message_id: "f", text: "마무리 중 온 답변", createdAt: "2026-10-24T00:00:00Z" });
    await off.fire(2500);
    detector.event({ type: "clip", wav: new Uint8Array(684), seconds: 1 });
    await off.flush();
    assert.equal(bodies(off).at(-1), `${FINISHING}\n오늘 날씨`);
    await turnOffWake(off);
    assert.equal(bodies(off).at(-1), "마무리 중 온 답변", "turning Hey dots off while finishing also restores it");
    assert.match(off.get("status").textContent, /취소/, "the phone still says the transcription was cancelled");
    assert.equal(off.posts.length, 0);
  } finally {
    off.restore();
  }
});

test("reply polls during a slow running-text acknowledgement keep the display status quiet; failures still show", async () => {
  const held = [];
  let hold = false;
  let fail = false;
  const h = await boot({
    language: "ko",
    storage: ready,
    write: (update) => (update.containerID !== 1 ? true : hold ? new Promise((resolve) => held.push(resolve)) : !fail),
  });
  try {
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.frame();
    const socket = h.sockets.at(-1);
    partial(socket, ["내일"]);
    await h.flush();
    const said = announcements(h);
    hold = true;
    partial(socket, ["내일 일정"]);
    await h.flush();
    assert.equal(held.length, 1);
    const polls = h.polls;
    for (let i = 0; i < 4; i++) await h.fire(2500);
    assert.equal(h.polls, polls + 4, "polling continues during the hold");
    assert.deepEqual(said, [], "no status chatter while the acknowledgement is pending");
    hold = false;
    while (held.length) {
      held.shift()(true);
      await h.flush();
    }
    assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정`);
    assert.deepEqual(said, [], "the acknowledged running text keeps the status it already had");
    assert.equal(h.get("display").textContent, "G2에 실시간 인식(미확정) 표시 중");
    fail = true;
    partial(socket, ["내일 일정 알려줘"]);
    await h.flush();
    assert.match(said.at(-1), /표시 갱신 실패/, "a failed running-text write is still reported");
    await h.fire(2500);
    assert.ok(!said.includes("G2 표시 요청 중"), "the poll retry stays quiet too");
    assert.match(said.at(-1), /표시 갱신 실패/);
  } finally {
    h.restore();
  }
});

test("an automatic submission whose response is lost or times out says storage is unconfirmed, never not sent, and is not replayed", async () => {
  for (const lost of ["network", "timeout"]) {
    const h = await boot({
      language: "ko",
      storage: ready,
      fetch: (_url, init) => {
        if (init?.method !== "POST")
          return Promise.resolve(new Response(JSON.stringify({ messages: [] }), { status: 200 }));
        // The relay may already have stored the utterance; only its response is lost.
        h.posts.push(init);
        if (lost === "network") return Promise.reject(new TypeError("Failed to fetch"));
        return new Promise((_resolve, reject) =>
          init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
        );
      },
    });
    try {
      await h.event(EVENT.LONG_PRESS, "textEvent");
      await h.frame();
      const socket = h.sockets.at(-1);
      partial(socket, ["내일 일정"]);
      await h.flush();
      await h.event(EVENT.RELEASE, "textEvent");
      socket.reply({ tokens: [{ text: "내일 일정 알려줘", is_final: true }], finished: true });
      await h.flush();
      if (lost === "timeout") await h.fire(45000);
      assert.equal(h.posts.length, 1, `${lost}: one submission`);
      const body = bodies(h).at(-1);
      assert.ok(!body.includes("전송하지 않았습니다"), `${lost}: G2 does not claim it was not sent: ${body}`);
      assert.ok(!body.includes("미확정"), `${lost}: the running text does not stay`);
      assert.match(body, /저장 여부는 확인되지 않았습니다/, `${lost}: G2 says storage is unconfirmed`);
      assert.match(h.get("status").textContent, /저장 여부는 확인되지 않았습니다/, `${lost}: so does the phone`);
      assert.equal(h.get("text").value, "내일 일정 알려줘", `${lost}: the transcript stays for an explicit resend`);
      for (let i = 0; i < 3; i++) await h.fire(2500);
      assert.equal(h.posts.length, 1, `${lost}: nothing is replayed automatically`);
    } finally {
      h.restore();
    }
  }
});

test("with auto-send off, a single reply deferred during a capture reaches G2 on release while the phone keeps the draft", async () => {
  const messages = [];
  const h = await boot({
    language: "ko",
    storage: { ...ready, [PREFS]: JSON.stringify({ wake: false, autoSend: false }) },
    messages,
  });
  try {
    await h.flush();
    assert.equal(h.get("auto-send").checked, false);
    await h.event(EVENT.LONG_PRESS, "textEvent");
    await h.frame();
    const socket = h.sockets.at(-1);
    partial(socket, ["내일 일정"]);
    await h.flush();
    messages.push({ message_id: "only", text: "하나뿐인 답변", createdAt: "2026-10-24T00:00:00Z" });
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정`, "the reply waits behind the running text");
    await h.event(EVENT.RELEASE, "textEvent");
    socket.reply({ tokens: [{ text: "내일 일정 알려줘", is_final: true }], finished: true });
    await h.flush();
    assert.equal(h.posts.length, 0, "review mode does not submit");
    assert.equal(bodies(h).at(-1), "하나뿐인 답변", "the deferred reply takes the body on release");
    assert.match(headers(h).at(-1), /^1\/1/);
    assert.equal(h.get("text").value, "내일 일정 알려줘", "the transcript waits in the field");
    assert.match(h.get("status").textContent, /확인한 뒤 전송하세요/, "the phone keeps the review prompt");
    for (let i = 0; i < 2; i++) await h.fire(2500);
    assert.equal(bodies(h).at(-1), "하나뿐인 답변", "later polls leave the reply in place");
    assert.equal(h.posts.length, 0);
    // The explicit Send then behaves as any typed send while the reply is read.
    h.get("send").onclick();
    await h.flush();
    assert.equal(h.posts.length, 1, "one submission on Send");
    assert.equal(JSON.parse(h.posts[0].body).text, "내일 일정 알려줘");
    assert.match(bodies(h).at(-1), /^서버에 저장됨/);
    messages.push({ message_id: "next", text: "새 답변", createdAt: "2026-10-24T00:00:01Z" });
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), "새 답변", "the answer to the submission replaces its notice");
    assert.equal(h.posts.length, 1);
  } finally {
    h.restore();
  }
});

// Merged paths: running text on G2 combined with owner deletion, retention expiry and the revision fence. A deletion
// or expiry changes the history revision but brings no reply, so it must never stand in for a deferred reply.

/** A manual hold with running text on G2; returns its Soniox socket. */
async function manualCapture(h, text = "내일 일정") {
  await h.event(EVENT.LONG_PRESS, "textEvent");
  await h.frame();
  const socket = h.sockets.at(-1);
  partial(socket, [text]);
  await h.flush();
  assert.equal(bodies(h).at(-1), `${LIVE}\n${text}`);
  return socket;
}
async function release(h, socket, text = "내일 일정 알려줘") {
  await h.event(EVENT.RELEASE, "textEvent");
  socket.reply({ tokens: [{ text, is_final: true }], finished: true });
  await h.flush();
}
/** `relay()` that also reports the retention cutoff `cutoff()` returns on every poll. */
function retained(server, cutoff) {
  const inner = relay(server);
  return async (url, init) => {
    const response = await inner(url, init);
    if (init?.method === "POST") return response;
    return Response.json({ ...(await response.json()), retention_cutoff: cutoff() });
  };
}
const day = (d) => `2026-10-${String(d).padStart(2, "0")}T00:00:00.000Z`;
const msg2 = (id, text, createdAt) => ({ message_id: id, text, createdAt });
const STOPPED = /전송하지 않았습니다/;

test("an owner deletion during running text keeps the caption, and the submission is shown as sent, not stopped", async () => {
  const server = { revision: 1, messages: [msg("old", "삭제될 답변")] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    const socket = await manualCapture(h);
    const audio = h.audio.length;
    server.revision = 2;
    server.messages = [];
    await h.fire(2500);
    assert.match(h.get("reply").textContent, /대화 기록이 삭제/, "the phone drops the old reply");
    assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정`, "the running text is current work and stays on G2");
    assert.equal(h.audio.length, audio, "the microphone is left alone");
    partial(socket, ["내일 일정 알려"]);
    await h.flush();
    assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정 알려`, "new running text still reaches G2 after the deletion");
    await release(h, socket);
    assert.equal(server.posts.length, 1);
    const body = bodies(h).at(-1);
    assert.match(body, /^서버에 저장됨/, `the deletion is not a reply, so the submission notice shows: ${body}`);
    assert.doesNotMatch(body, STOPPED);
    assert.ok(
      !bodies(h)
        .slice(-3)
        .some((b) => b.includes("삭제될 답변")),
      "the deleted reply never returns",
    );
    // A reply written after the deletion replaces the notice as usual.
    server.messages = [msg("new", "삭제 후 새 답변")];
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), "삭제 후 새 답변");
    assert.equal(server.posts.length, 1);
  } finally {
    h.restore();
  }
});

test("a reply written after a deletion during running text is deferred on G2 and shown on submission", async () => {
  const server = { revision: 1, messages: [msg("old", "삭제될 답변")] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    const socket = await manualCapture(h);
    server.revision = 2;
    server.messages = [msg("new", "삭제 후 새 답변")];
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "삭제 후 새 답변", "the phone shows the new reply");
    assert.match(h.get("status").textContent, /대화 기록이 삭제/, "the deletion is still announced");
    assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정`, "G2 keeps the running text");
    await release(h, socket);
    assert.equal(server.posts.length, 1);
    assert.equal(bodies(h).at(-1), "삭제 후 새 답변", "the deferred reply comes back on submission");
    assert.match(headers(h).at(-1), /^1\/1/);
  } finally {
    h.restore();
  }
});

test("expiry during running text is not a reply: submission, review and cancel never bring back an old reply", async () => {
  const start = () => ({
    revision: 1,
    messages: [msg2("m-2", "먼저 만료될 답변", day(2)), msg2("m-5", "남을 답변", day(5))],
  });
  // Auto-send on: the submission notice, not the old reply, follows the POST.
  {
    const server = start();
    let cutoff = day(1);
    const h = await boot({ language: "ko", storage: ready, fetch: retained(server, () => cutoff) });
    try {
      assert.equal(h.get("reply").textContent, "남을 답변");
      const socket = await manualCapture(h);
      cutoff = day(3);
      server.messages = server.messages.slice(1);
      await h.fire(2500);
      assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정`, "the running text stays");
      assert.equal(h.get("reply").textContent, "남을 답변", "the phone keeps the reply still kept");
      await release(h, socket);
      assert.equal(server.posts.length, 1);
      assert.match(bodies(h).at(-1), /^서버에 저장됨/, "expiry does not stand in for an answer");
      assert.doesNotMatch(h.get("status").textContent, /답변 수신/, "no reply is claimed");
    } finally {
      h.restore();
    }
  }
  // Auto-send off: G2 keeps the review prompt; nothing is submitted.
  {
    const server = start();
    let cutoff = day(1);
    const h = await boot({
      language: "ko",
      storage: { ...ready, [PREFS]: JSON.stringify({ wake: false, autoSend: false }) },
      fetch: retained(server, () => cutoff),
    });
    try {
      await h.flush();
      const socket = await manualCapture(h);
      cutoff = day(3);
      server.messages = server.messages.slice(1);
      await h.fire(2500);
      await release(h, socket);
      assert.equal(server.posts.length, 0);
      assert.equal(bodies(h).at(-1), "전사 완료 · 휴대폰에서 확인한 뒤 전송하세요.");
      assert.equal(h.get("text").value, "내일 일정 알려줘");
    } finally {
      h.restore();
    }
  }
  // Hey dots turned off mid-capture: G2 says it stopped.
  {
    const server = start();
    let cutoff = day(1);
    const h = await boot({ language: "ko", storage: ready, fetch: retained(server, () => cutoff) });
    try {
      await wakeCapture(h);
      cutoff = day(3);
      server.messages = server.messages.slice(1);
      await h.fire(2500);
      await turnOffWake(h);
      assert.match(bodies(h).at(-1), /^음성 입력을 멈췄습니다/);
      assert.equal(server.posts.length, 0);
    } finally {
      h.restore();
    }
  }
});

test("after a known revision, a legacy or malformed response during running text defers nothing to G2", async () => {
  for (const bad of [undefined, "2", -1, 1.5]) {
    const server = { revision: 1, messages: [msg("old", "알던 답변")] };
    const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
    try {
      const socket = await manualCapture(h);
      server.revision = bad;
      server.messages = [msg("old", "알던 답변"), msg("x", "검증되지 않은 답변")];
      await h.fire(2500);
      assert.match(h.get("status").textContent, /표시하지 않았습니다/, `${bad}: the response is dropped whole`);
      assert.equal(h.get("reply").textContent, "알던 답변", `${bad}: the phone does not show it`);
      assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정`, `${bad}: G2 keeps the running text`);
      await release(h, socket);
      assert.match(bodies(h).at(-1), /^서버에 저장됨/, `${bad}: no unverified reply is deferred to G2`);
      assert.ok(!bodies(h).includes("검증되지 않은 답변"));
    } finally {
      h.restore();
    }
  }
});

test("an automatic POST answered after a deletion neither says not sent nor leaves running text on G2", async () => {
  let settle;
  const server = {
    revision: 1,
    messages: [msg("old", "삭제될 답변")],
    post: () => new Promise((resolve) => (settle = resolve)),
  };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    const socket = await manualCapture(h);
    await release(h, socket);
    assert.equal(server.posts.length, 1);
    server.revision = 2;
    server.messages = [];
    await h.fire(2500);
    settle(Response.json({ status: "accepted" }));
    await h.flush();
    const body = bodies(h).at(-1);
    assert.doesNotMatch(body, STOPPED, `the relay accepted it: ${body}`);
    assert.ok(!body.includes("미확정"), "the running text does not stay");
    assert.ok(!body.includes("삭제될 답변"), "the deleted reply does not return");
    assert.match(body, /지워졌을 수 있습니다/, "G2 says the accepted question may have gone with the deletion");
    assert.match(h.get("status").textContent, /지워졌을 수 있습니다/);
    assert.equal(h.get("text").value, "");
    await h.fire(2500);
    assert.equal(server.posts.length, 1, "nothing is resent");
  } finally {
    h.restore();
  }
});

test("a reply written with a deletion during an automatic POST reaches G2 once the POST completes", async () => {
  let settle;
  const server = {
    revision: 1,
    messages: [msg("old", "삭제될 답변")],
    post: () => new Promise((resolve) => (settle = resolve)),
  };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    const socket = await manualCapture(h);
    await release(h, socket);
    assert.equal(server.posts.length, 1);
    // One poll while the POST is pending observes the deletion and a single new reply together.
    server.revision = 2;
    server.messages = [msg("new", "삭제 후 새 답변")];
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "삭제 후 새 답변", "the phone shows the new reply");
    assert.ok(!bodies(h).at(-1).includes("삭제 후 새 답변"), "G2 defers it behind the capture notice");
    settle(Response.json({ status: "accepted" }));
    await h.flush();
    assert.equal(bodies(h).at(-1), "삭제 후 새 답변", "the deferred reply comes back on G2");
    assert.match(headers(h).at(-1), /^1\/1/);
    assert.match(h.get("status").textContent, /지워졌을 수 있습니다/, "the phone keeps the deletion warning");
    assert.equal(h.get("text").value, "");
    const writes = bodies(h).length;
    for (let i = 0; i < 2; i++) await h.fire(2500);
    assert.equal(bodies(h).at(-1), "삭제 후 새 답변", "unchanged polls keep the reply on G2");
    assert.ok(
      !bodies(h)
        .slice(writes)
        .some((b) => b.includes("삭제될 답변") || b.includes("지워졌을 수 있습니다")),
      "neither the deleted reply nor the warning takes G2 back",
    );
    assert.equal(server.posts.length, 1, "nothing is resent");
  } finally {
    h.restore();
  }
});

test("an automatic POST refused with 410 says so on G2, keeps the transcript and resends with a new ID", async () => {
  const server = {
    revision: 1,
    messages: [],
    post: () => Promise.resolve(Response.json({ error: "Utterance was deleted" }, { status: 410 })),
  };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    const socket = await manualCapture(h);
    await release(h, socket);
    assert.equal(server.posts.length, 1);
    assert.match(bodies(h).at(-1), /서버가 이 질문을 받지 않았습니다/);
    assert.doesNotMatch(bodies(h).at(-1), STOPPED);
    assert.equal(h.get("text").value, "내일 일정 알려줘");
    await h.fire(2500);
    assert.equal(server.posts.length, 1, "no automatic replay");
    server.post = () => Promise.resolve(Response.json({ status: "stored" }));
    h.get("send").onclick();
    await h.flush();
    assert.equal(server.posts.length, 2);
    assert.notEqual(server.posts[1].id, server.posts[0].id, "the resend uses a new ID");
  } finally {
    h.restore();
  }
});

test("a deferred reply survives review mode, cancel and an unknown outcome, but not its own deletion", async () => {
  const off = { ...ready, [PREFS]: JSON.stringify({ wake: false, autoSend: false }) };
  // Review mode: the reply deferred during capture takes G2; a deletion afterwards clears it and Send shows as sent.
  {
    const server = { revision: 1, messages: [] };
    const h = await boot({ language: "ko", storage: off, fetch: relay(server) });
    try {
      await h.flush();
      const socket = await manualCapture(h);
      server.messages = [msg("only", "하나뿐인 답변")];
      await h.fire(2500);
      await release(h, socket);
      assert.equal(bodies(h).at(-1), "하나뿐인 답변");
      server.revision = 2;
      server.messages = [];
      await h.fire(2500);
      assert.match(bodies(h).at(-1), /대화 기록이 삭제/);
      h.get("send").onclick();
      await h.flush();
      assert.equal(server.posts.length, 1);
      assert.match(bodies(h).at(-1), /^서버에 저장됨/);
    } finally {
      h.restore();
    }
  }
  // Review mode: a deferred reply deleted before release does not come back; G2 shows the review prompt.
  {
    const server = { revision: 1, messages: [] };
    const h = await boot({ language: "ko", storage: off, fetch: relay(server) });
    try {
      await h.flush();
      const socket = await manualCapture(h);
      server.messages = [msg("gone", "곧 삭제될 답변")];
      await h.fire(2500);
      server.revision = 2;
      server.messages = [];
      await h.fire(2500);
      assert.equal(bodies(h).at(-1), `${LIVE}\n내일 일정`);
      await release(h, socket);
      assert.equal(bodies(h).at(-1), "전사 완료 · 휴대폰에서 확인한 뒤 전송하세요.");
      assert.equal(server.posts.length, 0);
    } finally {
      h.restore();
    }
  }
  // Cancel: a deferred reply deleted before Hey dots is turned off leaves "stopped", not an empty or old body.
  {
    const server = { revision: 1, messages: [] };
    const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
    try {
      await wakeCapture(h);
      server.messages = [msg("gone", "곧 삭제될 답변")];
      await h.fire(2500);
      server.revision = 2;
      server.messages = [];
      await h.fire(2500);
      await turnOffWake(h);
      assert.match(bodies(h).at(-1), /^음성 입력을 멈췄습니다/);
    } finally {
      h.restore();
    }
  }
  // Unknown outcome: the deferred reply takes G2, the phone keeps the unconfirmed-storage status, no replay.
  {
    const server = { revision: 1, messages: [], post: () => Promise.reject(new TypeError("Failed to fetch")) };
    const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
    try {
      const socket = await manualCapture(h);
      server.messages = [msg("only", "하나뿐인 답변")];
      await h.fire(2500);
      await release(h, socket);
      assert.equal(server.posts.length, 1);
      assert.equal(bodies(h).at(-1), "하나뿐인 답변");
      assert.match(h.get("status").textContent, /저장 여부는 확인되지 않았습니다/);
      assert.equal(h.get("text").value, "내일 일정 알려줘");
      for (let i = 0; i < 2; i++) await h.fire(2500);
      assert.equal(server.posts.length, 1);
    } finally {
      h.restore();
    }
  }
});

test("dashboard follows validated custom origins and blocks unsafe destinations", async () => {
  const h = await boot({ storage: { "dot-cloud-device-v1": DEVICE } });
  try {
    assert.equal(h.get("dashboard-link").href, "https://fixture.example/?lang=en");
    for (const value of [
      "javascript:alert(1)",
      "http://example.com",
      "https://u:p@example.com",
      "https://example.com/mcp",
      "https://example.com/?key=secret",
      "https://example.com/#secret",
    ]) {
      h.get("origin").value = value;
      h.get("origin").oninput();
      let prevented = false;
      h.get("dashboard-link").onclick({
        preventDefault() {
          prevented = true;
        },
      });
      assert.equal(prevented, true);
      assert.equal(h.get("dashboard-link").href, undefined);
      assert.equal(h.get("dashboard-address").value, "");
      assert.equal(h.get("copy-dashboard").disabled, true);
    }
    h.get("origin").value = " https://custom.example:8443/ ";
    h.get("origin").oninput();
    assert.equal(h.get("dashboard-link").href, "https://custom.example:8443/?lang=en");
    // The link carries the chosen language; the address shown and copied stays the origin.
    h.choose("ko");
    await h.flush();
    assert.equal(h.get("dashboard-link").href, "https://custom.example:8443/?lang=ko");
    assert.equal(h.get("dashboard-address").value, "https://custom.example:8443");
    assert.equal(h.get("dashboard-address").value, "https://custom.example:8443");
  } finally {
    h.restore();
  }
});

test("dashboard copy deduplicates clicks, handles failure, and ignores stale feedback after edits", async () => {
  let finish;
  const copies = [];
  const h = await boot({
    language: "ko",
    copy: (value) => {
      copies.push(value);
      return new Promise((resolve, reject) => {
        finish = { resolve, reject };
      });
    },
  });
  try {
    const first = h.get("copy-dashboard").onclick();
    await h.get("copy-dashboard").onclick();
    assert.equal(copies.length, 1);
    finish.reject(new Error("denied"));
    await first;
    assert.match(h.get("dashboard-status").textContent, /직접 복사/);
    assert.equal(h.get("dashboard-address").focused, true);
    assert.equal(h.get("dashboard-address").selected, true);
    const second = h.get("copy-dashboard").onclick();
    h.get("origin").value = "https://changed.example";
    h.get("origin").oninput();
    finish.resolve();
    await second;
    assert.equal(h.get("dashboard-status").textContent, "");
    assert.equal(h.get("dashboard-address").value, "https://changed.example");
    const third = h.get("copy-dashboard").onclick();
    finish.resolve();
    await third;
    assert.match(h.get("dashboard-status").textContent, /복사했습니다/);
    assert.equal(copies.at(-1), "https://changed.example");
  } finally {
    h.restore();
  }
});

const HANGUL = /[\u3131-\u318e\uac00-\ud7a3]/;
/** Every phone text the runtime wrote, and every G2 write, by where it went. */
const shownText = (h) => [
  ...[...h.elements].map(([id, element]) => [id, element.textContent]),
  ...h.writes.map((write) => [`g2:${write.containerName}`, write.content]),
];

const KANA = /[\u3040-\u30ff]/;

test("without a saved choice the phone's language is selected in the list and applies across phone statuses and G2, and nothing is saved", async () => {
  const h = await boot({ storage: ready, locale: "ko-KR" });
  try {
    await h.fire(2500);
    assert.equal(document.documentElement.lang, "ko");
    assert.equal(h.get("language").value, "ko", "the list selects Korean itself, not an automatic entry");
    assert.ok(!h.elements.has("language-auto"), "there is no automatic option to name");
    assert.equal(h.get("send").textContent, "Dot에 전송");
    assert.match(h.get("status").textContent, /저장된 서버 연결을 사용합니다/);
    assert.match(h.get("message-position").textContent, /아직 받은 메시지가 없습니다/);
    assert.ok(HANGUL.test(h.writes.filter((w) => w.containerID === 2).at(-1).content), "G2 header is Korean");
    assert.ok(!h.storage.has(LANGUAGE), "nothing is saved until the user chooses");
  } finally {
    h.restore();
  }
  // navigator.languages is preferred over navigator.language, regional variants match, and an unsupported first choice
  // falls through to the next one.
  const regional = await boot({ storage: ready, locale: "en-US", languages: ["pt-BR", "ja-JP", "en-US"] });
  try {
    assert.equal(document.documentElement.lang, "ja");
    assert.equal(regional.get("language").value, "ja");
    assert.equal(regional.get("record").textContent, "録音を開始");
    assert.ok(KANA.test(regional.get("status").textContent));
  } finally {
    regional.restore();
  }
  for (const [languages, lang, send, code] of [
    [["zh-CN"], "zh-Hans", "发送给 Dot", "zh"],
    [["zh-TW", "fr-CA"], "fr", "Envoyer à Dot", "fr"],
    [["de-AT"], "de", "An Dot senden", "de"],
    [["sv-SE"], "en", "Send to Dot", "en"],
  ]) {
    const h = await boot({ storage: ready, languages });
    try {
      assert.equal(document.documentElement.lang, lang, languages.join());
      assert.equal(h.get("language").value, code, languages.join());
      assert.equal(h.get("send").textContent, send, languages.join());
      assert.ok(!h.storage.has(LANGUAGE), "a detected language is not saved");
    } finally {
      h.restore();
    }
  }
  const english = await boot({ storage: ready });
  try {
    for (const [where, text] of shownText(english)) assert.ok(!HANGUL.test(text), `${where} is English: ${text}`);
  } finally {
    english.restore();
  }
});

test("the language list applies at once, rewrites the G2 header and is remembered", async () => {
  const h = await boot({ storage: ready });
  try {
    const header = () => h.writes.filter((w) => w.containerID === 2).at(-1)?.content;
    assert.ok(!HANGUL.test(header()));
    h.choose("ko");
    await h.flush();
    assert.equal(document.documentElement.lang, "ko");
    assert.equal(h.get("send").textContent, "Dot에 전송");
    assert.equal(h.get("soniox-console-text").textContent, "Soniox API 키 받기");
    assert.match(h.get("status").textContent, /한국어/);
    assert.ok(HANGUL.test(h.get("wake-status").textContent));
    assert.ok(HANGUL.test(header()), "G2 header follows the choice");
    assert.deepEqual(h.storageWrites.at(-1), [LANGUAGE, "ko"]);
    h.choose("de");
    await h.flush();
    assert.equal(h.get("send").textContent, "An Dot senden");
    assert.equal(h.get("language-label").textContent, "Sprache · Language");
    assert.equal(h.get("language").value, "de");
    assert.match(header(), /Mikrofon/, "G2 header is German");
    assert.deepEqual(h.storageWrites.at(-1), [LANGUAGE, "de"]);
    h.choose("en");
    await h.flush();
    assert.equal(h.get("send").textContent, "Send to Dot");
    assert.ok(!HANGUL.test(h.get("wake-status").textContent));
    assert.deepEqual(h.storageWrites.at(-1), [LANGUAGE, "en"]);
    assert.equal(h.get("language").value, "en");
  } finally {
    h.restore();
  }
  // An explicit choice outlives the phone's language; the list shows it after the saved value is read.
  const again = await boot({ storage: { ...ready, [LANGUAGE]: "ko" }, locale: "fr-FR" });
  try {
    assert.equal(again.get("language").value, "ko");
    assert.equal(again.get("record").textContent, "녹음 시작");
  } finally {
    again.restore();
  }
  // A radio-era "en" was an explicit choice too, so a Korean phone keeps it.
  const migrated = await boot({ storage: { ...ready, [LANGUAGE]: "en" }, locale: "ko-KR" });
  try {
    assert.equal(migrated.get("language").value, "en");
    assert.equal(document.documentElement.lang, "en");
    for (const [where, text] of shownText(migrated)) assert.ok(!HANGUL.test(text), `${where} is English: ${text}`);
  } finally {
    migrated.restore();
  }
});

test("a legacy saved auto or an unknown value is nothing saved: the phone's language is selected and nothing is written", async () => {
  for (const [raw, locale, code, send] of [
    ["auto", "it-IT", "it", "Invia a Dot"],
    ["auto", "ko-KR", "ko", "Dot에 전송"],
    ["pt", "de-DE", "de", "An Dot senden"],
  ]) {
    const h = await boot({ storage: { ...ready, [LANGUAGE]: raw }, locale });
    try {
      await h.flush();
      assert.equal(h.get("language").value, code, `${raw} on ${locale}`);
      assert.equal(h.get("send").textContent, send, `${raw} on ${locale}`);
      assert.ok(!h.storageWrites.some(([key]) => key === LANGUAGE), "nothing is rewritten at startup");
      // A native select fires change only when the selection changes, so keeping the detected language means picking
      // another language and then the detected one again; each change saves its concrete code, never auto.
      h.choose("en");
      await h.flush();
      assert.deepEqual(h.storageWrites.at(-1), [LANGUAGE, "en"]);
      assert.equal(h.get("language").value, "en");
      assert.equal(document.documentElement.lang, "en");
      assert.equal(h.get("send").textContent, "Send to Dot");
      h.choose(code);
      await h.flush();
      assert.deepEqual(h.storageWrites.at(-1), [LANGUAGE, code]);
      assert.equal(h.get("language").value, code);
      assert.equal(document.documentElement.lang, code);
      assert.equal(h.get("send").textContent, send);
      assert.deepEqual(
        h.storageWrites.filter(([key]) => key === LANGUAGE),
        [
          [LANGUAGE, "en"],
          [LANGUAGE, code],
        ],
        "only the two changes are written",
      );
    } finally {
      h.restore();
    }
  }
});

test("a phone language change while open changes nothing; the next launch without a saved choice detects again", async () => {
  const h = await boot({ storage: { [PREFS]: "", "dot-cloud-device-v1": DEVICE }, locale: "en-US" });
  try {
    h.get("soniox-key").value = KEY;
    h.get("soniox-remember").checked = false;
    h.get("soniox").onsubmit({ preventDefault() {} });
    await h.flush();
    assert.equal(h.opens(), 1);
    h.get("text").value = "draft in progress";
    const audio = h.audio.length;
    const writes = h.storageWrites.length;
    navigator.language = "ja-JP";
    h.listeners.get("languagechange")?.();
    await h.flush();
    assert.equal(document.documentElement.lang, "en", "the selection is not changed behind the user's back");
    assert.equal(h.get("language").value, "en");
    assert.equal(h.get("send").textContent, "Send to Dot");
    assert.equal(h.get("text").value, "draft in progress");
    assert.equal(h.get("disconnect").hidden, false, "still connected");
    assert.equal(h.audio.length, audio, "the microphone is neither closed nor reopened");
    assert.equal(h.storageWrites.length, writes, "a phone language change saves nothing");
    h.choose("ko");
    await h.flush();
    navigator.language = "fr-FR";
    h.listeners.get("languagechange")?.();
    await h.flush();
    assert.equal(document.documentElement.lang, "ko", "an explicit choice ignores the phone");
    assert.equal(h.get("language").value, "ko");
    assert.match(
      h.get("soniox-status").textContent,
      /메모리에만 보관/,
      "the session-only key status is kept, now in Korean",
    );
    assert.equal(h.get("text").value, "draft in progress");
    assert.equal(h.audio.length, audio, "the microphone is neither closed nor reopened");
  } finally {
    h.restore();
  }
  // Nothing was saved, so the next launch detects the phone's new language again.
  const next = await boot({ storage: { [PREFS]: "", "dot-cloud-device-v1": DEVICE }, locale: "ja-JP" });
  try {
    assert.equal(next.get("language").value, "ja");
    assert.equal(next.get("send").textContent, "Dot に送信");
  } finally {
    next.restore();
  }
});

test("an unreadable or late saved language never overrides the phone's language or a fresh choice", async () => {
  const unreadable = await boot({ storage: ready, language: "ko", readFail: [LANGUAGE] });
  try {
    for (const [where, text] of shownText(unreadable)) assert.ok(!HANGUL.test(text), `${where}: ${text}`);
  } finally {
    unreadable.restore();
  }
  const late = await boot({ storage: ready, language: "ko", hold: [LANGUAGE] });
  try {
    late.choose("en");
    await late.release(LANGUAGE);
    assert.equal(document.documentElement.lang, "en");
    for (const [where, text] of shownText(late)) assert.ok(!HANGUL.test(text), `${where}: ${text}`);
  } finally {
    late.restore();
  }
  // On a Korean phone, a choice made before the saved value is read wins over it as well.
  const before = await boot({ storage: ready, language: "de", hold: [LANGUAGE], locale: "ko-KR" });
  try {
    assert.equal(before.get("language").value, "ko", "the detected language is selected while the read is pending");
    before.choose("fr");
    await before.release(LANGUAGE);
    assert.equal(before.get("language").value, "fr");
    assert.equal(document.documentElement.lang, "fr");
    assert.deepEqual(before.storageWrites.at(-1), [LANGUAGE, "fr"]);
  } finally {
    before.restore();
  }
  // Without a choice, a late saved value replaces the detected language once it is read.
  const hydrated = await boot({ storage: ready, language: "de", hold: [LANGUAGE], locale: "ko-KR" });
  try {
    assert.equal(hydrated.get("language").value, "ko");
    await hydrated.release(LANGUAGE);
    assert.equal(hydrated.get("language").value, "de");
    assert.equal(document.documentElement.lang, "de");
    assert.ok(!hydrated.storageWrites.some(([key]) => key === LANGUAGE), "reading a choice never rewrites it");
  } finally {
    hydrated.restore();
  }
  const unsaved = await boot({ storage: ready });
  try {
    unsaved.writeFail = true;
    unsaved.choose("ko");
    await unsaved.flush();
    assert.match(unsaved.get("status").textContent, /언어 선택을 저장하지 못했습니다/);
  } finally {
    unsaved.restore();
  }
});

test("helper-module errors read in English by default", async () => {
  const h = await boot({ storage: { [PREFS]: "" } });
  try {
    h.get("code").value = "not-a-key";
    h.get("pair").onsubmit({ preventDefault() {} });
    assert.match(h.get("pair-status").textContent, /^Paste the whole 64-character connection key/);
    assert.equal(h.get("code").attributes.get("aria-invalid"), "true");
  } finally {
    h.restore();
  }
});

test("switching language keeps the draft, the key being typed, a session-only key, the connection and the microphone", async () => {
  const h = await boot({ storage: { [PREFS]: "", "dot-cloud-device-v1": DEVICE } });
  try {
    h.get("soniox-key").value = KEY;
    h.get("soniox-remember").checked = false;
    h.get("soniox").onsubmit({ preventDefault() {} });
    await h.flush();
    assert.match(h.get("soniox-status").textContent, /kept only until you close the app/);
    assert.equal(h.opens(), 1, "Hey dots opened the microphone with the session-only key");
    h.get("text").value = "draft in progress";
    h.get("soniox-key").value = "partly typed replacement";
    const writes = h.storageWrites.length;
    const audio = h.audio.length;
    const polls = h.polls;
    h.choose("ko");
    await h.flush();
    h.choose("en");
    await h.flush();
    assert.equal(h.get("text").value, "draft in progress");
    assert.equal(h.get("soniox-key").value, "partly typed replacement");
    assert.match(h.get("soniox-status").textContent, /kept only until you close the app/);
    assert.equal(h.get("disconnect").hidden, false, "still connected");
    assert.equal(h.audio.length, audio, "the microphone is neither closed nor reopened");
    assert.deepEqual(
      h.storageWrites.slice(writes).map(([key]) => key),
      [LANGUAGE, LANGUAGE],
      "only the language choice is saved",
    );
    await h.fire(2500);
    assert.equal(h.polls, polls + 1, "reply polling continues");
  } finally {
    h.restore();
  }
});

// Staged replies (issue #5): the model's acknowledgement before work, then the final answer for the same utterance.
const ack = (utterance, text, createdAt = "2026-10-26T00:00:01Z") => ({
  message_id: `ack_${utterance}`,
  utterance_id: utterance,
  stage: "ack",
  seq: 1,
  text,
  createdAt,
});
const final = (utterance, text, createdAt = "2026-10-26T00:00:02Z") => ({
  message_id: `reply_${utterance}`,
  utterance_id: utterance,
  stage: "final",
  seq: 2,
  text,
  createdAt,
});

test("the capture's own acknowledgement and final reach G2 while its POST is pending, and both stay readable", async () => {
  let settle;
  const server = { revision: 1, messages: [], post: () => new Promise((resolve) => (settle = resolve)) };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    const socket = await manualCapture(h);
    await release(h, socket);
    assert.equal(server.posts.length, 1);
    const id = server.posts[0].id;
    assert.equal(bodies(h).at(-1), `${FINISHING}\n내일 일정`);
    // The model acknowledged this utterance before the submission response came back.
    server.messages = [ack(id, "내일 일정을 확인해 볼게요.")];
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), "내일 일정을 확인해 볼게요.", "the capture's acknowledgement takes G2");
    assert.match(headers(h).at(-1), /^1\/1 · 중간 답변 · 최종 답변 대기/, "G2 names the intermediate stage");
    assert.match(h.get("status").textContent, /중간 답변 수신 · 최종 답변 대기/);
    assert.equal(h.get("reply").textContent, "내일 일정을 확인해 볼게요.");
    assert.equal(h.get("message-position").textContent, "1 / 1개 메시지 · 중간 답변 · 최종 답변 대기");
    server.messages = [ack(id, "내일 일정을 확인해 볼게요."), final(id, "내일 오후 2시에 회의가 있어요.")];
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), "내일 오후 2시에 회의가 있어요.", "the reader at the tail follows the final");
    assert.match(headers(h).at(-1), /^2\/2 · 최종 답변/, "the final is its own entry after the acknowledgement");
    assert.equal(h.get("reply").textContent, "내일 오후 2시에 회의가 있어요.");
    assert.equal(h.get("message-position").textContent, "2 / 2개 메시지 · 최종 답변");
    assert.match(h.get("status").textContent, /최종 답변 수신.*중간 답변도 이전 메시지에 남아 있습니다/);
    const writes = bodies(h).length;
    settle(Response.json({ status: "accepted" }));
    await h.flush();
    for (let i = 0; i < 2; i++) await h.fire(2500);
    assert.deepEqual(bodies(h).slice(writes), [], "the late submission response and duplicate polls leave the final");
    assert.ok(
      !bodies(h).some((b) => b.includes("서버 저장")),
      "no waiting notice ever replaces a reply to this utterance",
    );
    assert.equal(server.posts.length, 1);
    // The existing G2 navigation reads the acknowledgement again, unchanged, and the phone buttons do too.
    await h.event(EVENT.SCROLL_TOP, "textEvent");
    assert.equal(bodies(h).at(-1), "내일 일정을 확인해 볼게요.");
    assert.match(
      headers(h).at(-1),
      /^1\/2 · 중간 답변(?! · 최종 답변 대기)/,
      "its final is kept, so nothing is pending",
    );
    assert.equal(h.get("message-position").textContent, "1 / 2개 메시지 · 중간 답변");
    h.get("next-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "내일 오후 2시에 회의가 있어요.");
    h.get("prev-message").onclick();
    await h.flush();
    assert.equal(h.get("reply").textContent, "내일 일정을 확인해 볼게요.");
  } finally {
    h.restore();
  }
});

test("a long reply is split with markers in the selected language and still fits after a switch", async () => {
  const text = "word ".repeat(900);
  const h = await boot({
    storage: ready,
    messages: [{ message_id: "long-reply", text, createdAt: "2026-10-23T00:00:00Z" }],
  });
  try {
    await h.fire(2500);
    const body = () => h.writes.filter((w) => w.containerID === 1).at(-1).content;
    assert.match(body(), /\n\(continues\)$/);
    assert.ok(!HANGUL.test(body()));
    assert.equal(h.get("next").hidden, false);
    h.get("next").onclick();
    await h.flush();
    assert.match(body(), /^\(continued\)\n/);
    h.choose("ko");
    await h.flush();
    assert.match(body(), /^\(이어서\)\n/, "the part being read is rewritten in Korean");
    assert.ok(body().length <= 2000);
    h.choose("en");
    await h.flush();
    assert.match(body(), /^\(continued\)\n/);
    assert.ok(body().length <= 2000);
  } finally {
    h.restore();
  }
});

test("an earlier utterance's acknowledgement and final wait behind live running text, and both stay in history", async () => {
  const server = { revision: 1, messages: [] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    const first = await manualCapture(h);
    await release(h, first);
    const id = server.posts[0].id;
    server.messages = [ack(id, "찾아볼게요.")];
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), "찾아볼게요.");
    // A new capture is recording when the earlier utterance's final arrives.
    const second = await manualCapture(h, "그리고 모레");
    server.messages = [ack(id, "찾아볼게요."), final(id, "내일은 비 예보가 있어요.")];
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "내일은 비 예보가 있어요.", "the phone shows the final at once");
    assert.equal(bodies(h).at(-1), `${LIVE}\n그리고 모레`, "live running text keeps the G2 body");
    await release(h, second, "그리고 모레는");
    assert.equal(server.posts.length, 2);
    assert.equal(bodies(h).at(-1), "내일은 비 예보가 있어요.", "the deferred final comes back after submission");
    assert.match(headers(h).at(-1), /^2\/2 · 최종 답변/);
    h.get("prev-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "찾아볼게요.", "the acknowledgement is still readable before its final");
  } finally {
    h.restore();
  }
});

test("a reader on an older reply keeps it while another utterance's acknowledgement is joined by its final", async () => {
  const server = {
    revision: 1,
    messages: [msg2("a", "첫 답변", day(20)), msg2("b", "둘째 답변", day(21))],
  };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), "둘째 답변");
    h.get("prev-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "첫 답변");
    const writes = bodies(h).length;
    server.messages = [...server.messages, ack("u", "확인할게요.", day(22))];
    await h.fire(2500);
    assert.match(
      headers(h).at(-1),
      /^1\/3(?! · (중간|최종) 답변)/,
      "a reply without an acknowledgement has no stage label",
    );
    server.messages = [...server.messages, final("u", "확인했어요.", day(23))];
    await h.fire(2500);
    assert.match(headers(h).at(-1), /^1\/4(?! · (중간|최종) 답변)/, "the final is counted beside its acknowledgement");
    assert.deepEqual(bodies(h).slice(writes), [], "the body being read is never replaced");
    h.get("next-message").onclick();
    h.get("next-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "확인할게요.");
    assert.match(headers(h).at(-1), /^3\/4 · 중간 답변(?! · 최종 답변 대기)/);
    h.get("next-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "확인했어요.");
    assert.match(headers(h).at(-1), /^4\/4 · 최종 답변/);
  } finally {
    h.restore();
  }
});

test("a switch rewrites the app's own notices in place but never a Dot reply, even one matching a placeholder", async () => {
  const h = await boot({
    storage: ready,
    messages: [{ message_id: "echo", text: "Waiting for a reply.", createdAt: "2026-10-23T00:00:00Z" }],
  });
  const body = () => h.writes.filter((w) => w.containerID === 1).at(-1).content;
  try {
    await h.fire(2500);
    assert.equal(h.get("reply").textContent, "Waiting for a reply.");
    h.choose("ko");
    await h.flush();
    assert.equal(h.get("reply").textContent, "Waiting for a reply.", "Dot's words are never translated");
    assert.equal(body(), "Waiting for a reply.");
    // A G2 notice and the phone's system reply text follow the language.
    h.get("disconnect").onclick();
    await h.flush();
    assert.equal(h.get("reply").textContent, "연결을 해제했습니다.");
    h.choose("en");
    await h.flush();
    assert.equal(h.get("reply").textContent, "Disconnected.");
    assert.equal(body(), "Disconnected.");
    // The pairing result next to the form follows too.
    h.get("code").value = "not-a-key";
    h.get("pair").onsubmit({ preventDefault() {} });
    assert.match(h.get("pair-status").textContent, /^Paste the whole 64-character/);
    h.choose("ko");
    await h.flush();
    assert.match(h.get("pair-status").textContent, /^연결 키는 서버 대시보드에 표시된/);
  } finally {
    h.restore();
  }
});

test("a reader on an acknowledgement behind newer messages keeps its body when the final arrives; only the label changes", async () => {
  const server = { revision: 1, messages: [ack("u", "찾아볼게요.", day(22)), msg2("b", "다른 알림", day(23))] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    await h.fire(2500);
    h.get("prev-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "찾아볼게요.");
    assert.match(headers(h).at(-1), /^1\/2 · 중간 답변 · 최종 답변 대기/);
    const writes = bodies(h).length;
    server.messages = [...server.messages, final("u", "찾았어요.", day(24))];
    await h.fire(2500);
    assert.deepEqual(bodies(h).slice(writes), [], "the acknowledgement being read stays on G2");
    assert.match(headers(h).at(-1), /^1\/3 · 중간 답변(?! · 최종 답변 대기)/);
    assert.equal(h.get("message-position").textContent, "1 / 3개 메시지 · 중간 답변");
    assert.equal(h.get("reply").textContent, "찾아볼게요.");
  } finally {
    h.restore();
  }
});

test("a capture notice on G2 is rewritten in the new language while the capture continues", async () => {
  const h = await boot({ storage: ready });
  const body = () => h.writes.filter((w) => w.containerID === 1).at(-1).content;
  try {
    await h.event(EVENT.LONG_PRESS);
    assert.match(body(), /^Recording · let go/);
    const opens = h.opens();
    h.choose("ko");
    await h.flush();
    assert.match(body(), /^녹음 중 · 손을 떼면/);
    assert.equal(h.opens(), opens, "the capture keeps its microphone");
    assert.equal(h.get("stop").disabled, false, "the capture is still running");
  } finally {
    h.restore();
  }
});

test("failed pairing feedback follows the chosen language for HTTP, network and timeout failures", async () => {
  for (const failure of [401, 500, "network", "timeout"]) {
    const h = await boot({
      fetch: async (_url, init) => {
        if (failure === "network") throw new TypeError("synthetic network failure");
        if (failure === "timeout")
          return new Promise((_, reject) => {
            init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
          });
        return new Response("{}", { status: failure });
      },
    });
    try {
      h.get("code").value = "a".repeat(64);
      h.get("pair").onsubmit({ preventDefault() {} });
      if (failure === "timeout") await h.fire(15000);
      await h.flush();
      assert.match(h.get("pair-status").textContent, /key|server/, `English failure: ${failure}`);
      h.choose("ko");
      await h.flush();
      assert.ok(HANGUL.test(h.get("pair-status").textContent), `Korean failure: ${failure}`);
      h.choose("en");
      await h.flush();
      assert.ok(!HANGUL.test(h.get("pair-status").textContent), `English again: ${failure}`);
    } finally {
      h.restore();
    }
  }
});

test("a visible phone partial changes only its label when the language changes", async () => {
  const h = await boot({ storage: ready });
  try {
    await h.event(EVENT.LONG_PRESS);
    await h.frame();
    partial(h.sockets.at(-1), ["original user words"]);
    await h.flush();
    assert.equal(h.get("partial").textContent, "Live transcript (not final): original user words");
    h.choose("ko");
    await h.flush();
    assert.equal(h.get("partial").textContent, "실시간 인식 (미확정): original user words");
    h.choose("en");
    await h.flush();
    assert.equal(h.get("partial").textContent, "Live transcript (not final): original user words");
  } finally {
    h.restore();
  }
});

test("an acknowledgement seen after its final reads before it, and a relay that stops sending it keeps it", async () => {
  // A capped or reordered batch can carry the final first; the acknowledgement then joins just before it.
  const server = { revision: 1, messages: [final("u", "답입니다.", day(22))] };
  const h = await boot({ language: "ko", storage: ready, fetch: relay(server) });
  try {
    await h.fire(2500);
    assert.equal(bodies(h).at(-1), "답입니다.");
    assert.match(headers(h).at(-1), /^1\/1(?! · (중간|최종) 답변)/, "no acknowledgement is kept, so no stage label");
    const writes = bodies(h).length;
    server.messages = [final("u", "답입니다.", day(22)), ack("u", "볼게요.", day(21))];
    for (let i = 0; i < 2; i++) await h.fire(2500);
    assert.deepEqual(bodies(h).slice(writes), [], "the reader stays on the final");
    assert.match(headers(h).at(-1), /^2\/2 · 최종 답변/);
    h.get("prev-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "볼게요.");
    // The 0.6.0 relay leaves an answered acknowledgement out of its polls; a kept one is not dropped for that.
    server.messages = [ack("v", "확인할게요.", day(23))];
    await h.fire(2500);
    server.messages = [final("v", "확인했어요.", day(24))];
    await h.fire(2500);
    assert.equal(h.get("message-position").textContent, "1 / 4개 메시지 · 중간 답변");
    for (let i = 0; i < 3; i++) h.get("next-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "확인했어요.");
    h.get("prev-message").onclick();
    await h.flush();
    assert.equal(bodies(h).at(-1), "확인할게요.");
  } finally {
    h.restore();
  }
});

test("stage labels and their statuses follow the chosen language, and labels are rewritten on a switch", async () => {
  const server = { revision: 1, messages: [ack("u", "Let me check.", day(22))] };
  const h = await boot({ storage: ready, fetch: relay(server) });
  try {
    await h.fire(2500);
    assert.match(headers(h).at(-1), /^1\/1 · Interim reply · final answer coming/);
    assert.equal(h.get("message-position").textContent, "Message 1 of 1 · Interim reply · final answer coming");
    assert.match(h.get("status").textContent, /interim reply received · final answer coming/);
    server.messages = [ack("u", "Let me check.", day(22)), final("u", "Found it.", day(23))];
    await h.fire(2500);
    assert.match(headers(h).at(-1), /^2\/2 · Final answer/);
    assert.match(h.get("status").textContent, /final answer received.*interim reply stays in the previous message/);
    for (const [where, text] of shownText(h)) assert.ok(!HANGUL.test(text), `${where} is English: ${text}`);
    h.choose("ko");
    await h.flush();
    assert.match(headers(h).at(-1), /^2\/2 · 최종 답변/);
    assert.equal(h.get("message-position").textContent, "2 / 2개 메시지 · 최종 답변");
    assert.equal(h.get("reply").textContent, "Found it.", "Dot's words are never translated");
  } finally {
    h.restore();
  }
});

// Every catalog, read as shipped, so each language is checked against its own G2 forms.
const CATALOGS = Object.fromEntries(
  await Promise.all(
    ["en", "de", "fr", "es", "it", "zh", "ja", "ko"].map(async (code) => [
      code,
      (await import(`../even-app/src/messages/${code}.ts`))[code],
    ]),
  ),
);
// Short G2 microphone labels per language: on (listening for Hey dots), may still be on, and off.
const G2_MIC = {
  en: { wake: "Mic on · waiting for Hey dots", unsure: "Mic may still be on", off: "Hey dots off · Mic off" },
  de: {
    wake: "Mikrofon an · wartet auf Hey dots",
    unsure: "Mikrofon evtl. noch an",
    off: "Hey dots aus · Mikrofon aus",
  },
  fr: {
    wake: "Micro allumé · attend Hey dots",
    unsure: "Micro peut-être encore allumé",
    off: "Hey dots désactivé · Micro coupé",
  },
  es: {
    wake: "Micrófono encendido · esperando Hey dots",
    unsure: "Micrófono quizá aún encendido",
    off: "Hey dots desactivado · Micrófono apagado",
  },
  it: {
    wake: "Microfono acceso · attende Hey dots",
    unsure: "Microfono forse ancora acceso",
    off: "Hey dots disattivato · Microfono spento",
  },
  zh: { wake: "麦克风开启 · 等待 Hey dots", unsure: "麦克风可能仍开启", off: "Hey dots 已关闭 · 麦克风关闭" },
  ja: { wake: "マイクオン · Hey dots 待機中", unsure: "マイクがまだオンの可能性", off: "Hey dots オフ · マイクオフ" },
  ko: {
    wake: "마이크 켜짐 · Hey dots 대기",
    unsure: "마이크가 아직 켜져 있을 수 있음",
    off: "Hey dots 꺼짐 · 마이크 꺼짐",
  },
};

// The G2 header is one line of a 560px container whose scrollbar and padding take the right edge. On the official
// simulator's framebuffer Hangul, Han and kana advance 17-21px, Latin letters and digits 9-11px, and a space or the
// middle dot about 6px, so the estimate counts the most of each and a character count cannot say what fits.
const WIDE = /[\p{sc=Hangul}\p{sc=Han}\u3000-\u30ff\uff01-\uff60\uffe0-\uffe6]/u;
const g2Width = (text) =>
  Array.from(text).reduce((width, char) => width + (WIDE.test(char) ? 21 : char === " " || char === "·" ? 6 : 11), 0);
const G2_HEADER = 548;

test("the G2 header keeps the whole microphone state on one line behind a long interim-reply prefix", async () => {
  for (const [code, mic] of Object.entries(G2_MIC)) {
    // Reading the twelfth message, an interim reply whose final answer is still coming: the longest header prefix.
    const replies = Array.from({ length: 11 }, (_, i) => msg2(`m${i}`, `reply ${i}`, day(i + 1)));
    const server = { revision: 1, messages: [...replies, ack("u", "interim words from Dot", day(12))] };
    const h = await boot({ language: code, storage: ready, fetch: relay(server) });
    const header = () => headers(h).at(-1);
    const { ackLabel, g2MicCore } = CATALOGS[code];
    // The interim stage stays; where the detail does not fit beside it, the bare on, off or may-be-on state ends it.
    const check = (expected, bare, what) => {
      assert.ok(g2Width(header()) <= G2_HEADER, `${code} ${what} fits: ${header()}`);
      assert.match(header(), /12\/12/, `${code} ${what} keeps the position: ${header()}`);
      assert.ok(header().includes(` · ${ackLabel}`), `${code} ${what} keeps the interim stage: ${header()}`);
      assert.ok(
        header().endsWith(expected) || header().endsWith(` · ${g2MicCore[bare]}`),
        `${code} ${what} ends with the whole state "${expected}" or "${g2MicCore[bare]}": ${header()}`,
      );
    };
    try {
      await h.fire(2500);
      assert.equal(bodies(h).at(-1), "interim words from Dot");
      h.get("text").value = "draft in progress";
      assert.equal(h.opens(), 1, `${code}: Hey dots opened the microphone`);
      await h.frame();
      check(mic.wake, "on", "listening");
      // Turning Hey dots off closes the microphone.
      h.get("wake-enabled").checked = false;
      h.get("wake-enabled").onchange();
      await h.flush();
      check(mic.off, "off", "off");
      assert.equal(h.get("text").value, "draft in progress");
      // A typed draft keeps Hey dots paused, so it is sent away before listening resumes.
      h.get("text").value = "";
      // Back on, then a stop the host does not confirm.
      h.get("wake-enabled").checked = true;
      h.get("wake-enabled").onchange();
      await h.flush();
      assert.equal(h.opens(), 2, `${code}: the microphone opened again`);
      h.audioResults.push(false);
      h.get("wake-enabled").checked = false;
      h.get("wake-enabled").onchange();
      await h.flush();
      check(mic.unsure, "unsure", "unconfirmed stop");
      // The reply, the reader position and the draft are untouched.
      assert.equal(bodies(h).at(-1), "interim words from Dot");
      assert.equal(h.get("reply").textContent, "interim words from Dot");
    } finally {
      h.restore();
    }
  }
});

test("a manual recording keeps saying the microphone is on when Hey dots is turned off or a draft is typed", async () => {
  for (const [code, m] of Object.entries(CATALOGS)) {
    const h = await boot({ language: code, storage: ready });
    const recordingShown = (what) => {
      assert.equal(h.audio.at(-1).open, true, `${code} ${what}: the capture's microphone is still open`);
      assert.ok(
        headers(h).at(-1).endsWith(m.g2Mic.micOnRecording),
        `${code} ${what}: G2 says the microphone is recording: ${headers(h).at(-1)}`,
      );
      assert.equal(h.get("wake-status").textContent, m.micOnRecording, `${code} ${what}: the phone says so too`);
    };
    try {
      await h.event(EVENT.LONG_PRESS, "textEvent");
      await h.frame();
      recordingShown("recording");
      h.get("wake-enabled").checked = false;
      h.get("wake-enabled").onchange();
      await h.flush();
      recordingShown("Hey dots off");
      h.get("text").value = "typed meanwhile";
      h.get("text").oninput();
      await h.flush();
      recordingShown("typing");
      h.get("text").value = "";
      h.get("text").oninput();
      await h.flush();
      recordingShown("draft cleared");
      // Releasing still ends the capture and closes the microphone.
      await h.event(EVENT.RELEASE, "textEvent");
      assert.equal(h.audio.at(-1).open, false, `${code}: release closes the microphone`);
      assert.ok(headers(h).at(-1).endsWith(m.g2Mic.micOffProcessing), `${code}: ${headers(h).at(-1)}`);
      assertNoConcurrentOpen(h.audio);
    } finally {
      h.restore();
    }
  }
});

test("G2 gesture feedback and the interim or final stage stay in the header beside the whole microphone state", async () => {
  for (const [code, m] of Object.entries(CATALOGS)) {
    // A full history of 100 replies gives the longest position; the last is an interim reply still awaiting its final.
    const time = (i) =>
      `2026-10-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`;
    const replies = Array.from({ length: 99 }, (_, i) => msg2(`m${i}`, `reply ${i}`, time(i)));
    const server = { revision: 1, messages: [...replies, ack("u", "interim words")] };
    let exitAccepted = true;
    const h = await boot({ language: code, storage: ready, fetch: relay(server), shutdown: () => exitAccepted });
    const core = m.g2MicCore ?? {};
    const check = (what, { stage, note, mic }) => {
      const header = headers(h).at(-1);
      assert.ok(g2Width(header) <= G2_HEADER, `${code} ${what} fits: ${header}`);
      assert.ok(header.startsWith(m.replyPosition(100, 100)), `${code} ${what} keeps the position: ${header}`);
      if (stage) assert.ok(header.includes(` · ${stage}`), `${code} ${what} keeps the stage "${stage}": ${header}`);
      if (note) assert.ok(header.includes(` · ${note} · `), `${code} ${what} keeps the note "${note}": ${header}`);
      assert.ok(
        mic.some((state) => state && header.endsWith(` · ${state}`)),
        `${code} ${what} ends with the microphone state: ${header}`,
      );
    };
    try {
      await h.fire(2500);
      assert.equal(bodies(h).at(-1), "interim words");
      await h.frame();
      const on = [m.g2Mic.micOnWake, core.on];
      check("listening", { stage: m.ackLabel, mic: on });
      await h.fire(6000);
      const quiet = [m.g2Mic.wakeListeningNoSound, core.on];
      check("no sound yet", { stage: m.ackLabel, mic: quiet });
      // Scrolling past the last reply is answered only in the header.
      await h.event(EVENT.SCROLL_BOTTOM, "textEvent");
      check("last reply", { note: m.edge(100, 1), mic: quiet });
      // A refused exit is answered only in the header too.
      exitAccepted = false;
      await h.event(EVENT.DOUBLE_CLICK, "textEvent");
      check("exit refused", { note: m.exitFailed, mic: quiet });
      // The final answer arrives and the reader at the tail follows it.
      server.messages = [...replies.slice(1), ack("u", "interim words"), final("u", "final words")];
      await h.fire(2500);
      assert.equal(bodies(h).at(-1), "final words");
      check("final", { stage: m.finalLabel, mic: quiet });
      // A stop the host does not confirm is the longest state; the stage and a gesture note still fit beside it.
      h.audioResults.push(false);
      h.get("wake-enabled").checked = false;
      h.get("wake-enabled").onchange();
      await h.flush();
      const unsure = [m.g2Mic.micStopUnconfirmed, core.unsure];
      check("unconfirmed stop", { stage: m.finalLabel, mic: unsure });
      await h.event(EVENT.SCROLL_BOTTOM, "textEvent");
      check("last reply, unconfirmed stop", { note: m.edge(100, 1), mic: unsure });
    } finally {
      h.restore();
    }
  }
});

test("while Hey dots waits for the host to open the microphone, the G2 header never says it is off", async () => {
  for (const [code, m] of Object.entries(CATALOGS)) {
    const time = (i) =>
      `2026-10-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`;
    const replies = Array.from({ length: 99 }, (_, i) => msg2(`m${i}`, `reply ${i}`, time(i)));
    const server = { revision: 1, messages: [...replies, ack("u", "interim words")] };
    const h = await boot({ language: code, storage: ready, fetch: relay(server) });
    const header = () => headers(h).at(-1);
    try {
      await h.fire(2500);
      await h.frame();
      h.get("wake-enabled").checked = false;
      h.get("wake-enabled").onchange();
      await h.flush();
      // The longest header: the last of 100 replies, an interim one, with a scroll note beside the microphone state.
      await h.event(EVENT.SCROLL_BOTTOM, "textEvent");
      let open;
      h.audioResults.push(new Promise((resolve) => (open = resolve)));
      h.get("wake-enabled").checked = true;
      h.get("wake-enabled").onchange();
      await h.flush();
      assert.equal(h.audio.at(-1).open, true, `${code}: the open is requested and not answered yet`);
      assert.ok(header().includes(` · ${m.edge(100, 1)} · `), `${code}: the note stays: ${header()}`);
      assert.ok(Array.from(header()).length <= 70, `${code}: ${header()}`);
      assert.ok(!header().endsWith(` · ${m.g2MicCore.off}`), `${code}: a pending open is not called off: ${header()}`);
      open(true);
      await h.flush();
      await h.frame();
      assert.ok(header().endsWith(` · ${m.g2MicCore.on}`) || header().endsWith(m.g2Mic.micOnWake), header());
    } finally {
      h.restore();
    }
  }
});

test("without a Soniox key the G2 header keeps the reply position, gesture notes and microphone state on one line", async () => {
  for (const [code, m] of Object.entries(CATALOGS)) {
    const server = { revision: 1, messages: [1, 2, 3].map((i) => msg2(`m${i}`, `reply ${i}`, day(i))) };
    let exitAccepted = true;
    const paired = { [PREFS]: "", "dot-cloud-device-v1": DEVICE };
    const h = await boot({ language: code, storage: paired, fetch: relay(server), shutdown: () => exitAccepted });
    const check = (what, note) => {
      const header = headers(h).at(-1);
      assert.ok(g2Width(header) <= G2_HEADER, `${code} ${what} fits the header: ${header} (${g2Width(header)})`);
      assert.ok(header.startsWith(m.replyPosition(3, 3)), `${code} ${what} keeps the position: ${header}`);
      if (note) assert.ok(header.includes(` · ${note} · `), `${code} ${what} keeps the note "${note}": ${header}`);
      assert.ok(
        [m.wakeBlocked.transcriber, m.g2MicCore.off].some((state) => header.endsWith(` · ${state}`)),
        `${code} ${what} ends with the whole microphone state: ${header}`,
      );
    };
    try {
      await h.fire(2500);
      assert.equal(bodies(h).at(-1), "reply 3");
      assert.equal(h.opens(), 0, `${code}: without a key the microphone stays closed`);
      check("latest reply");
      await h.event(EVENT.SCROLL_BOTTOM, "textEvent");
      check("last reply", m.edge(3, 1));
      exitAccepted = false;
      await h.event(EVENT.DOUBLE_CLICK, "textEvent");
      check("exit refused", m.exitFailed);
      assert.equal(bodies(h).at(-1), "reply 3", `${code}: the body is untouched`);
    } finally {
      h.restore();
    }
  }
});

test("the G2 startup header is fitted to one line like every later header", async () => {
  for (const [code, m] of Object.entries(CATALOGS)) {
    // A phone in this language with saved settings still loading: the header G2 starts with, before any later notice.
    const h = await boot({ languages: [code], storage: ready, hold: [PREFS] });
    try {
      const startup = h.startup.textObject.find((t) => t.containerID === 2).content;
      assert.ok(g2Width(startup) <= G2_HEADER, `${code} startup header fits: ${startup} (${g2Width(startup)})`);
      assert.equal(startup, m.wakeBlocked.settings, `${code} startup header says why Hey dots waits`);
      assert.equal(headers(h).at(-1) ?? startup, startup, `${code} the first rewrite keeps the same header`);
    } finally {
      h.restore();
    }
  }
});

test("two Gather accounts send typed questions through D1 and the real companion to isolated G2 displays", async () => {
  const { Gather } = await import("../lib/gather.ts");
  const { D1Store } = await import("../lib/relay/store.ts");
  const { importPairingSecret } = await import("../lib/relay/core.ts");
  const { database } = await import("./helpers/d1.mjs");
  const { TestRelay, testPairingSecret } = await import("./helpers/relay.mjs");
  const db = database(), store = new D1Store(db), backend = new TestRelay(store);
  const gather = new Gather(store, importPairingSecret(testPairingSecret), async (_url, init) => {
    const rpc = JSON.parse(init.body), account = init.headers.Authorization.slice(7);
    const result = rpc.params.name === "agents.list"
      ? { agents: [{ agentId: account + "-agent", name: "Authorized AI" }] }
      : { status: "answered", questionId: account + "-question", answer: account + ": 5 · 안녕하세요" };
    return Response.json({ result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
  });
  try {
    for (const account of ["gather:a", "gather:b"]) {
      await gather.connect(account, { access_token: account, refresh_token: "synthetic", expires_in: 3600 }, "lens");
      await gather.select(account, account + "-agent");
      const paired = await backend.pair((await backend.pairing(account)).code);
      const h = await boot({ storage: { "dot-cloud-device-v1": JSON.stringify({ origin: "https://fixture.example", token: paired.token }), [PREFS]: "" }, fetch: async (url, init) => {
        const device = await backend.authenticate(init.headers.Authorization.slice(7));
        if (url.endsWith("/utterances")) return Response.json(await gather.submit(device, JSON.parse(init.body), backend));
        return Response.json({ ...await backend.poll(device), poll_after_ms: 20000 });
      } });
      try {
        h.get("text").value = "2 + 3?";
        h.get("send").click();
        // Real WebCrypto completes on Node's event loop, unlike the fake UI timer boundary.
        for (let i = 0; i < 30; i++) { await new Promise(setImmediate); await h.flush(); }
        await h.fire(20000);
        for (let i = 0; i < 30; i++) { await new Promise(setImmediate); await h.flush(); }
        assert.equal(bodies(h).at(-1), account + ": 5 · 안녕하세요");
        assert.ok(h.timer(20000), "Gather uses the slower poll cadence");
      } finally { await h.event(EVENT.LEAVE); h.restore(); }
    }
  } finally { db.sqlite.close(); }
});

test("Gather overlength response keeps the draft and explains the limit in Korean", async () => {
 const h=await boot({language:"ko",storage:ready,fetch:async(_url,init)=>init?.method==="POST"?Response.json({error:"Gather accepts at most 2000 characters; split this question before sending"},{status:400}):Response.json({messages:[],conversation_revision:1,poll_after_ms:20000})});
 try {h.get("text").value="가".repeat(2001);h.get("send").click();await h.flush();assert.equal(h.get("text").value.length,2001);assert.match(h.get("status").textContent,/2,000/);assert.match(h.get("status").textContent,/나누어서/);} finally {await h.event(EVENT.LEAVE);h.restore();}
});

test("Gather refusals are terminal once per question and do not repeat on every poll", async () => {
 let state="refused";
 const h=await boot({storage:ready,fetch:async(_url,init)=>init?.method==="POST"?Response.json({status:"accepted",backend:"gather"}):Response.json({messages:[],conversation_revision:1,poll_after_ms:20000,gather_status:state})});
 try{
  await h.flush();assert.match(bodies(h).at(-1),/refused/);const first=h.writes.length;
  await h.fire(20000);assert.equal(h.writes.length,first,"unchanged refusal is quiet");
  state="waiting";h.get("text").value="another question";h.get("send").click();await h.flush();
  assert.match(bodies(h).at(-1),/selected agent/);
  state="refused";await h.fire(20000);assert.match(bodies(h).at(-1),/refused/);
 }finally{await h.event(EVENT.LEAVE);h.restore();}
});

test("Gather timeout leaves running Hey dots captions in place and waits until speech ends", async () => {
  const st = { messages: [], state: "waiting" };
  const h = await boot({
    storage: ready,
    fetch: async () =>
      Response.json({ messages: st.messages, conversation_revision: 1, poll_after_ms: 20000, gather_status: st.state }),
  });
  try {
    await h.frame();
    const detector = h.detectors.at(-1);
    detector.event({ type: "wake" });
    await h.flush();
    detector.event({ type: "audio", pcm: new Uint8Array(640) });
    await h.flush();
    partial(h.sockets.at(-1), ["my running question"]);
    await h.flush();
    const before = bodies(h).at(-1);
    st.state = "timeout";
    await h.fire(20000);
    assert.equal(bodies(h).at(-1), before);
    partial(h.sockets.at(-1), ["my running question continues"]);
    await h.flush();
    assert.match(bodies(h).at(-1), /continues/);
    h.get("wake-enabled").checked = false;
    h.get("wake-enabled").onchange();
    await h.flush();
    await h.fire(20000);
    assert.match(bodies(h).at(-1), /timed out/);
  } finally {
    await h.event(EVENT.LEAVE);
    h.restore();
  }
});

test("recovered answer removes timeout notice while an older reply is selected", async () => {
  const st = {
    messages: [
      { message_id: "a", text: "first", createdAt: "2026-10-24T00:00:00Z" },
      { message_id: "b", text: "second", createdAt: "2026-10-24T00:00:01Z" },
    ],
    state: "waiting",
  };
  const h = await boot({
    storage: ready,
    fetch: async (_u, i) =>
      i?.method === "POST"
        ? Response.json({ status: "accepted", backend: "gather" })
        : Response.json({
            messages: st.messages,
            conversation_revision: 1,
            poll_after_ms: 20000,
            gather_status: st.state,
          }),
  });
  try {
    await h.flush();
    h.get("prev-message").click();
    await h.flush();
    h.get("text").value = "q";
    h.get("send").click();
    await h.flush();
    st.state = "timeout";
    await h.fire(20000);
    assert.match(bodies(h).at(-1), /timed out/);
    st.state = "answered";
    st.messages.push({ message_id: "c", text: "recovered", createdAt: "2026-10-24T00:01:00Z" });
    await h.fire(20000);
    assert.equal(bodies(h).at(-1), "first");
    assert.doesNotMatch(h.get("status").textContent, /timed out/);
  } finally {
    await h.event(EVENT.LEAVE);
    h.restore();
  }
});

test("leaving during Gather discovery and resending twice keeps one ID and one dispatch", async () => {
  const { Gather } = await import("../lib/gather.ts"),
    { D1Store } = await import("../lib/relay/store.ts"),
    { importPairingSecret } = await import("../lib/relay/core.ts"),
    { database } = await import("./helpers/d1.mjs"),
    { TestRelay, testPairingSecret } = await import("./helpers/relay.mjs");
  const db = database(),
    store = new D1Store(db),
    relay = new TestRelay(store);
  let hold,
    slow = false,
    asks = 0;
  const gate = new Promise((r) => (hold = r));
  const rp = (v) => Response.json({ result: { content: [{ type: "text", text: JSON.stringify(v) }] } });
  const g = new Gather(store, importPairingSecret(testPairingSecret), async (_u, i) => {
    const p = JSON.parse(i.body).params;
    if (p.name === "agents.list") {
      if (slow) await gate;
      return rp({ agents: [{ agentId: "a", name: "A" }] });
    }
    asks++;
    return rp({ status: "waiting_for_answer", questionId: "q" + asks });
  });
  await g.connect("gather:a", { access_token: "a", refresh_token: "r", expires_in: 3600 }, "c");
  await g.select("gather:a", "a");
  const paired = await relay.pair((await relay.pairing("gather:a")).code);
  slow = true;
  const ids = [],
    bg = [];
  const h = await boot({
    language: "en",
    storage: {
      "dot-cloud-device-v1": JSON.stringify({ origin: "https://fixture.example", token: paired.token }),
      [PREFS]: "",
    },
    fetch: async (url, init) => {
      const d = await relay.authenticate(paired.token);
      if (init?.method === "POST") {
        const b = JSON.parse(init.body);
        ids.push(b.id);
        const w = g.submit(d, b, relay).then(
          (r) => Response.json(r),
          (e) => Response.json({ error: e.message }, { status: e.status ?? 500 }),
        );
        bg.push(w);
        return Promise.race([
          w,
          new Promise((_, j) => init.signal?.addEventListener("abort", () => j(new DOMException("x", "AbortError")))),
        ]);
      }
      return Response.json({ ...(await relay.poll(d)), poll_after_ms: 20000, gather_status: await g.status(d) });
    },
  });
  const settle = async () => {
    for (let i = 0; i < 30; i++) {
      await new Promise(setImmediate);
      await h.flush();
    }
  };
  try {
    h.get("text").value = "my question";
    h.get("send").click();
    await settle();
    await h.event(EVENT.LEAVE);
    await settle();
    await h.event(EVENT.ENTER);
    await settle();
    h.get("send").click();
    await settle();
    assert.doesNotMatch(h.get("status").textContent, /deleted or expired/);
    assert.match(h.get("status").textContent, /confirm/);
    assert.equal(h.get("text").value, "");
    h.get("send").click();
    await settle();
    hold();
    await Promise.all(bg);
    await settle();
    assert.equal(ids.length, 2, "the third click has no draft to resend");
    assert.equal(new Set(ids).size, 1, "in-flight retries retain the original ID");
    assert.equal(asks, 1, "only the original request dispatches");
  } finally {
    hold();
    await Promise.all(bg);
    h.restore();
    db.sqlite.close();
  }
});
