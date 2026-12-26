import { z } from "zod";
import { hash, randomSecret, RelayError, type Device, type Relay, type Store } from "./relay/core";

export const GATHER = "https://gatherhome.vercel.app";
export const LENS = "https://hey-dots-g2.keenranger.chatgpt.site";
export function gatherConfiguration(origin: string, trusted: { lensOrigin?: string; providerOrigin?: string } = {}) {
  const exactOrigin = (value?: string) => {
    if (!value) throw new RelayError(503, "Gather deployment is not configured");
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== value || url.username || url.password || url.hostname.endsWith("."))
      throw new RelayError(503, "Invalid Gather deployment configuration");
    return value;
  };
  let provider = GATHER;
  if (trusted.lensOrigin || trusted.providerOrigin || origin !== LENS) {
    const lens = exactOrigin(trusted.lensOrigin);
    provider = exactOrigin(trusted.providerOrigin);
    if (origin !== lens || lens === LENS || provider === GATHER)
      throw new RelayError(503, "Gather deployment configuration does not match this host");
  }
  return { client: origin + "/api/gather/client", callback: origin + "/api/gather/callback", provider };
}
const Tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
});
type Session = { tokens: z.infer<typeof Tokens>; expires: number; agent?: string; client: string; provider?: string };
const agentSchema = z.object({ agentId: z.string().min(1).max(300), name: z.string().max(300) });
const agentsSchema = z.object({ agents: z.array(agentSchema).max(100) });
const outcomeSchema = z
  .object({
    status: z.enum(["answered", "waiting_for_answer", "refused", "over", "not_sent"]),
    questionId: z.string().max(64).optional(),
    answer: z.string().min(1).max(6000).optional(),
  })
  .refine(
    (value) => value.status !== "answered" || typeof value.answer === "string",
    "An answered question must include its answer",
  );
type Job = {
  device: string;
  textHash: string;
  agent: string;
  status: "sending" | "waiting" | "answered" | "refused" | "unknown" | "timeout";
  questionId?: string;
  next: number;
  until: number;
};

/** Tokens never enter browser/device storage. Each explicit approval creates a separate Lens tenant. */
export class Gather {
  private store: Store;
  private key: Promise<CryptoKey | null>;
  private fetcher: typeof fetch;
  private now: () => number;
  private provider: string;
  constructor(
    store: Store,
    key: Promise<CryptoKey | null>,
    fetcher: typeof fetch = fetch,
    now = Date.now,
    provider = GATHER,
  ) {
    this.store = store;
    this.key = key;
    this.fetcher = fetcher;
    this.now = now;
    this.provider = provider;
  }
  async seal(owner: string, value: unknown) {
    const key = await this.key;
    if (!key) throw new RelayError(503, "Connection encryption is not configured");
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(owner) },
      key,
      new TextEncoder().encode(JSON.stringify(value)),
    );
    return JSON.stringify({ iv: Array.from(iv), encrypted: Array.from(new Uint8Array(encrypted)) });
  }
  async open<T>(owner: string, value: string): Promise<T> {
    try {
      const key = await this.key;
      if (!key) throw Error();
      const sealed = JSON.parse(value);
      return JSON.parse(
        new TextDecoder().decode(
          await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: new Uint8Array(sealed.iv), additionalData: new TextEncoder().encode(owner) },
            key,
            new Uint8Array(sealed.encrypted),
          ),
        ),
      );
    } catch {
      throw new RelayError(401, "Reconnect Gather");
    }
  }
  async session(owner: string) {
    const row = await this.store.get(owner, "gather", "session");
    if (!row) throw new RelayError(401, "Reconnect Gather");
    if ((row.expires_at ?? 0) <= this.now()) {
      await this.store.compareAndDelete(owner, "gather", "session", row.value);
      throw new RelayError(401, "Reconnect Gather");
    }
    const value = await this.open<Session>(owner, row.value);
    if ((value.provider ?? GATHER) !== this.provider) throw new RelayError(401, "Reconnect Gather");
    return { row, value };
  }
  async connect(owner: string, tokens: unknown, client: string, provider = this.provider) {
    if (provider !== this.provider) throw new RelayError(503, "Gather provider does not match this deployment");
    const value: Session = {
      tokens: Tokens.parse(tokens),
      expires: this.now() + Tokens.parse(tokens).expires_in * 1000,
      client,
      provider,
    };
    await this.store.put({
      owner,
      kind: "gather",
      id: "session",
      value: await this.seal(owner, value),
      expires_at: this.now() + 30 * 86400000,
    });
  }
  async token(owner: string) {
    let { row, value } = await this.session(owner);
    if (value.expires > this.now() + 30000) return value.tokens.access_token;
    // A durable lease prevents concurrent refresh-token rotations across requests/instances.
    const lease = { ...row, id: "refresh", value: JSON.stringify(randomSecret()), expires_at: this.now() + 45000 };
    const old = await this.store.get(owner, "gather", "refresh");
    if (old && (old.expires_at ?? 0) > this.now()) throw new RelayError(503, "Gather is renewing; try again shortly");
    const acquired = old ? await this.store.compareAndSwap(lease, old.value) : await this.store.insert(lease);
    if (!acquired) throw new RelayError(503, "Gather is renewing; try again shortly");
    try {
      ({ row, value } = await this.session(owner));
      if (value.expires > this.now() + 30000) return value.tokens.access_token;
      const response = await this.fetcher((value.provider ?? GATHER) + "/token", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: value.tokens.refresh_token,
          client_id: value.client,
        }),
      });
      if (!response.ok)
        throw new RelayError(
          response.status === 400 || response.status === 401 ? 401 : 503,
          "Reconnect Gather or retry later",
        );
      const tokens = Tokens.parse(await response.json());
      // Selection may change during the provider exchange. Merge into the current row;
      // never recreate a disconnected session or retain a consumed refresh token.
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = await this.session(owner);
        const updated = { ...current.value, tokens, expires: this.now() + tokens.expires_in * 1000 };
        if (
          await this.store.compareAndSwap({ ...current.row, value: await this.seal(owner, updated) }, current.row.value)
        )
          return tokens.access_token;
      }
      // Never retry a consumed refresh credential if metadata churn exhausts the merge budget.
      await this.store.remove(owner, "gather", "session");
      throw new RelayError(401, "Reconnect Gather after concurrent connection changes");
    } finally {
      await this.store.compareAndDelete(owner, "gather", "refresh", lease.value);
    }
  }
  async call(owner: string, name: string, args: unknown) {
    const token = await this.token(owner);
    const response = await this.fetcher(((await this.session(owner)).value.provider ?? GATHER) + "/mcp", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: randomSecret(),
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    if (!response.ok)
      throw new RelayError(response.status === 401 ? 401 : 503, "Gather request failed; reconnect if access ended");
    const rpc = (await response.json()) as {
      error?: unknown;
      result?: { isError?: boolean; content?: { type: string; text?: string }[] };
    };
    if (rpc.error || rpc.result?.isError) throw new RelayError(403, "Gather refused this action");
    const content = rpc.result?.content?.find((item) => item.type === "text")?.text;
    if (!content) throw new RelayError(502, "Gather returned no result");
    return JSON.parse(content) as unknown;
  }
  async agents(owner: string) {
    const result = agentsSchema.parse(await this.call(owner, "agents.list", {}));
    return result.agents.filter((agent) => agent.agentId !== "guide");
  }
  async select(owner: string, agent: string) {
    if (!(await this.agents(owner)).some((item) => item.agentId === agent))
      throw new RelayError(409, "Choose a currently authorized agent");
    const { row, value } = await this.session(owner);
    if (!(await this.store.compareAndSwap({ ...row, value: await this.seal(owner, { ...value, agent }) }, row.value)))
      throw new RelayError(409, "Connection changed; refresh");
  }
  async submit(device: Device, input: unknown, relay: Relay) {
    if (typeof (input as { text?: unknown })?.text === "string" && (input as { text: string }).text.length > 2000)
      throw new RelayError(400, "Gather accepts at most 2000 characters; split this question before sending");
    const question = z
      .object({ id: z.string().uuid(), text: z.string().min(1).max(2000) })
      .strict()
      .parse(input);
    const { value } = await this.session(device.owner);
    if (!value.agent) throw new RelayError(409, "Choose an agent in Gather setup first");
    const job: Job = {
      device: device.id,
      textHash: await hash(question.text),
      agent: value.agent,
      status: "sending",
      next: this.now() + 30000,
      until: this.now() + 5 * 60000,
    };
    const row = {
      owner: device.owner,
      kind: "gather-job",
      id: question.id,
      value: JSON.stringify(job),
      expires_at: this.now() + 62 * 86400000,
    };
    const inserted = await this.store.insert(row);
    if (!inserted) {
      const existing = await this.store.get(device.owner, row.kind, row.id);
      if (!existing) throw new RelayError(410, "Question was erased or disconnected");
      const saved = JSON.parse(existing.value) as Job;
      if (saved.textHash !== job.textHash || saved.device !== job.device)
        throw new RelayError(409, "Question ID already used");
      // Existing relay tombstones/retention fences also apply to Gather retries.
      await relay.validateSubmission(device, question, saved.status === "sending");
      return {
        id: question.id,
        backend: "gather",
        status: saved.status === "answered" ? "replied" : saved.status === "waiting" ? "accepted" : saved.status,
      };
    }
    try {
      if (!(await this.agents(device.owner)).some((agent) => agent.agentId === job.agent))
        throw new RelayError(403, "Agent no longer authorized");
    } catch (error) {
      await this.store.compareAndDelete(row.owner, row.kind, row.id, row.value);
      throw error;
    }
    try {
      await relay.submit(device, question);
    } catch (error) {
      await this.store.compareAndDelete(row.owner, row.kind, row.id, row.value);
      throw error;
    }
    try {
      await relay.validateSubmission(device, question);
      const result = outcomeSchema.parse(
        await this.call(device.owner, "agents.ask", { agentId: job.agent, question: question.text }),
      );
      await this.accept(row, job, result, relay);
    } catch {
      // agents.ask has no idempotency key: a lost response must never be resent automatically.
      // Tool-level errors may occur after Gather has stored and announced the ask.
      job.status = "unknown";
      await this.store.compareAndSwap({ ...row, value: JSON.stringify(job) }, row.value);
    }
    return {
      id: question.id,
      backend: "gather",
      status: job.status === "answered" ? "replied" : job.status === "waiting" ? "accepted" : job.status,
    };
  }
  private async accept(
    row: { owner: string; kind: string; id: string; value: string; expires_at: number | null },
    job: Job,
    result: z.infer<typeof outcomeSchema>,
    relay: Relay,
  ) {
    // Check again after network I/O: disconnect/revoke cannot accept a late answer.
    await this.session(row.owner);
    job.questionId = result.questionId;
    job.status =
      result.status === "answered"
        ? "answered"
        : result.status === "waiting_for_answer" && result.questionId
          ? "waiting"
          : "refused";
    if (job.status === "answered" && result.answer)
      await relay.reply(row.owner, { utterance_id: row.id, text: result.answer });
    job.next = this.now() + 20000;
    await this.store.compareAndSwap({ ...row, value: JSON.stringify(job) }, row.value);
  }
  async expire(device: Device) {
    if (!this.store.expireGatherJobs) throw new RelayError(503, "Gather expiration storage is unavailable");
    await this.store.expireGatherJobs(device.owner, device.id, this.now());
  }
  async progress(device: Device, relay: Relay, expirationChecked = false) {
    await this.session(device.owner);
    if (!expirationChecked) await this.expire(device);
    const rows = this.store.pendingGatherJobs
      ? await this.store.pendingGatherJobs(device.owner, device.id, this.now())
      : await this.store.list(device.owner, "gather-job");
    for (const row of rows) {
      if ((row.expires_at ?? 0) <= this.now()) {
        await this.store.remove(row.owner, row.kind, row.id);
        continue;
      }
      const job = JSON.parse(row.value) as Job;
      if (job.device !== device.id || job.status !== "waiting" || job.next > this.now()) continue;
      if (job.until <= this.now()) {
        job.status = "timeout";
        await this.store.compareAndSwap({ ...row, value: JSON.stringify(job) }, row.value);
        continue;
      }
      const lease = { ...job, next: this.now() + 45000 };
      const leased = { ...row, value: JSON.stringify(lease) };
      if (!(await this.store.compareAndSwap(leased, row.value))) continue;
      try {
        await this.accept(
          leased,
          lease,
          outcomeSchema.parse(await this.call(device.owner, "agents.result", { questionId: job.questionId })),
          relay,
        );
      } catch (error) {
        if (error instanceof RelayError && error.status === 401) throw error;
      }
      break; // At most one bounded long-poll per device request, none while idle.
    }
  }
  async status(device: Device) {
    const latest = this.store.latestGatherJob ? await this.store.latestGatherJob(device.owner, device.id) : undefined;
    const rows = this.store.latestGatherJob
      ? latest
        ? [latest]
        : []
      : await this.store.list(device.owner, "gather-job");
    const jobs = rows
      .map((row) => JSON.parse(row.value) as Job)
      .filter((job) => job.device === device.id && job.until + 3300000 > this.now());
    return jobs.sort((a, b) => b.until - a.until)[0]?.status ?? null;
  }
  async recover(owner: string) {
    await this.session(owner);
    let resumed = 0;
    for (const row of await this.store.list(owner, "gather-job")) {
      const job = JSON.parse(row.value) as Job;
      if (job.status !== "timeout" || !job.questionId || (row.expires_at ?? 0) <= this.now()) continue;
      resumed += Number(
        await this.store.compareAndSwap(
          { ...row, value: JSON.stringify({ ...job, status: "waiting", next: 0, until: this.now() + 300000 }) },
          row.value,
        ),
      );
    }
    return { resumed };
  }
  async eraseJobs(owner: string) {
    if (this.store.eraseGatherJobs) return this.store.eraseGatherJobs(owner);
    for (const row of await this.store.list(owner, "gather-job")) await this.store.remove(owner, row.kind, row.id);
  }
  async erase(owner: string, relay: Relay) {
    await this.session(owner);
    // Erasure and its tombstones invalidate all in-flight replies atomically.
    return relay.deleteConversations(owner);
  }
  async disconnect(owner: string, relay: Relay, erase = false) {
    const row = await this.store.get(owner, "gather", "session");
    let session: { value: Session } | null = null;
    let remoteRevocation: "unavailable" | "failed" | "revoked" | "not_needed" = row ? "unavailable" : "not_needed";
    if (row) {
      try {
        const value = await this.open<Session>(owner, row.value);
        if ((value.provider ?? GATHER) === this.provider) session = { value };
      } catch {
        /* Cookie proof still authorizes local cleanup of this owner only. */
      }
    }
    if (!this.store.disconnectGather) throw new RelayError(503, "Atomic Gather disconnect storage is unavailable");
    await this.store.disconnectGather(owner, erase ? new Date(this.now()).toISOString() : undefined);
    // Keep the existing method argument for callers; storage owns the atomic transition.
    void relay;
    if (!session) return { localDisconnected: true, remoteRevocation };
    try {
      const response = await this.fetcher((session.value.provider ?? GATHER) + "/token/revocation", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        body: new URLSearchParams({
          token: session.value.tokens.refresh_token,
          token_type_hint: "refresh_token",
          client_id: session.value.client,
        }),
      });
      remoteRevocation = response.ok ? "revoked" : "failed";
    } catch {
      remoteRevocation = "failed";
      /* Local disconnection remains effective if the provider cannot be reached. */
    }
    return { localDisconnected: true, remoteRevocation };
  }
}

export const sessionOwner = async (cookie: string) => "gather:" + (await hash(cookie));
