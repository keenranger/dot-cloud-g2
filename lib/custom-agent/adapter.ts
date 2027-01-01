import { z } from "zod";
import { Relay, RelayError, type Store } from "../relay/core";
import { dispatch, INITIALIZE_PROTOCOL } from "../relay/mcp";

// Reusable request handler: no socket or credential issuer. Authentication belongs to the host.
// A host must supply independently authenticated Even and Dot principals for the same connection.
export type AgentConnection = { owner: string; deviceId: string; connectionId: string };
type Options = {
  relay: Relay;
  store: Store;
  authenticate: (token: string, audience: "even" | "dot") => Promise<AgentConnection | null>;
  connectionActive?: (owner: string, deviceId: string) => Promise<boolean>;
  timeoutMs?: number;
  pollMs?: number;
  waitUntil?: (task: Promise<void>) => void;
};
const chatInput = z.object({
  model: z.string().min(1).max(128),
  messages: z.tuple([z.object({ role: z.literal("user"), content: z.string().trim().min(1).max(4000) }).strict()]),
  stream: z.boolean().optional(),
});
const rpcInput = z
  .object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string().max(256), z.number().finite(), z.null()]).optional(),
    method: z.string().max(128),
    params: z.unknown().optional(),
  })
  .strict();
const allowedTools = new Set(["get_pending_utterances", "acknowledge_g2_utterance", "reply_to_g2", "get_status"]);
function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
function errorDetails(error: unknown) {
  if (error instanceof RelayError) return { status: error.status, message: error.message };
  if (error instanceof z.ZodError) return { status: 400, message: "Invalid request parameters" };
  return { status: 500, message: "Custom Agent request could not be completed" };
}
function failure(error: unknown) {
  const { status, message } = errorDetails(error);
  return json({ error: { message, type: "custom_agent_error" } }, status);
}
async function body(request: Request, signal?: AbortSignal) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    throw new RelayError(415, "Use application/json");
  if (Number(request.headers.get("content-length")) > 32_768) throw new RelayError(413, "Request body is too large");
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (reader) {
      const next = signal ? await whileActive(() => reader.read(), signal) : await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 32_768) throw new RelayError(413, "Request body is too large");
      chunks.push(next.value);
    }
  } finally {
    const cancelling = reader?.cancel().catch(() => {});
    if (!signal) await cancelling;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new RelayError(400, "Invalid JSON");
  }
}
function whileActive<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return operation();
      })
      .then(
        (value) => {
          signal.removeEventListener("abort", abort);
          resolve(value);
        },
        (error) => {
          signal.removeEventListener("abort", abort);
          reject(error);
        },
      );
  });
}
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export class CustomAgentAdapter {
  private options: Options;
  private arrival = 0;
  private preparing = new Map<
    number,
    { device?: { owner: string; id: string }; cancelled?: string; expiresAt: number }
  >();
  private newest = new Map<string, number>();
  private revoked = new Map<string, number>();
  // Admission is process-local. This adapter is not a distributed hosted service.
  // Only plain data crosses request contexts: workerd rejects aborting another request's I/O objects.
  private active = new Map<string, { deviceId: string; expiresAt: number; cancelled?: string }>();
  cancel(owner: string, deviceId?: string) {
    if (this.preparing.size) this.revoked.set(JSON.stringify([owner, deviceId ?? null]), this.arrival);
    for (const request of this.preparing.values()) {
      if (request.device?.owner === owner && (deviceId === undefined || request.device.id === deviceId))
        request.cancelled = "Connection was revoked";
    }
    const current = this.active.get(owner);
    if (current && (deviceId === undefined || current.deviceId === deviceId)) {
      current.cancelled = "Connection was revoked";
      this.active.delete(owner);
    }
  }
  constructor(options: Options) {
    this.options = options;
  }
  protected scope(connection: AgentConnection) {
    return JSON.stringify(["custom-agent", connection.owner, connection.deviceId, connection.connectionId]);
  }
  private async principal(request: Request, audience: "even" | "dot") {
    const token = /^Bearer ([^\s]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!token) throw new RelayError(401, "Connection token is required");
    const connection = await this.options.authenticate(token, audience);
    if (!connection || !connection.owner || !connection.deviceId || !connection.connectionId)
      throw new RelayError(401, "Invalid connection token");
    // The default isolates new subscriptions; a host can reuse a supported existing owner session.
    return {
      owner: this.scope(connection),
      id: connection.deviceId,
    };
  }
  private discard(owner: string, id: string) {
    // A stalled/rejected tombstone must not prevent deleting this question, or hold admission open.
    // These are best-effort writes: an unavailable store cannot guarantee durable cancellation.
    const tombstone = Promise.resolve().then(() =>
      this.options.store.insert({
        owner,
        kind: "erased-utterance",
        id,
        value: JSON.stringify({ createdAt: new Date().toISOString() }),
        expires_at: null,
      }),
    );
    const removal = Promise.resolve()
      .then(() => this.options.store.remove(owner, "utterance", id))
      .then(() =>
        Promise.all([
          this.options.store.remove(owner, "message", `ack_${id}`),
          this.options.store.remove(owner, "message", `reply_${id}`),
        ]),
      );
    const cleanup = Promise.allSettled([tombstone, removal]).then((results) => {
      if (results.some((result) => result.status === "rejected")) console.warn("custom_agent_cleanup_failed");
    });
    try {
      this.options.waitUntil?.(cleanup);
    } catch {
      // A closed host request context must not replace the original timeout/cancellation response.
      console.warn("custom_agent_cleanup_context_unavailable");
    }
  }
  async handle(request: Request): Promise<Response> {
    let finalize = () => {};
    try {
      const path = new URL(request.url).pathname;
      if (path === "/mcp" && request.method === "POST") return await this.mcp(request);
      if (!["/v1/models", "/v1/chat/completions"].includes(path)) throw new RelayError(404, "Unknown route");
      const deadlineAt = Date.now() + (this.options.timeoutMs ?? 45_000);
      for (const [ticket, pending] of this.preparing) {
        if (pending.expiresAt <= Date.now()) {
          pending.cancelled = "Request deadline expired";
          this.preparing.delete(ticket);
        }
      }
      const order = ++this.arrival;
      const preparation: { device?: { owner: string; id: string }; cancelled?: string; expiresAt: number } = {
        expiresAt: deadlineAt,
      };
      this.preparing.set(order, preparation);
      const controller = new AbortController();
      const abort = () => controller.abort(new RelayError(499, "Request was cancelled"));
      request.signal.addEventListener("abort", abort, { once: true });
      if (request.signal.aborted) abort();
      const timer = setTimeout(
        () => controller.abort(new RelayError(504, "Custom Agent request exceeded its deadline")),
        this.options.timeoutMs ?? 45_000,
      );
      let admitted: string | undefined;
      let lease: { deviceId: string; expiresAt: number; cancelled?: string } | undefined;
      const checkCancellation = () => {
        const device = preparation.device;
        const revoked =
          device &&
          Math.max(
            this.revoked.get(JSON.stringify([device.owner, null])) ?? 0,
            this.revoked.get(JSON.stringify([device.owner, device.id])) ?? 0,
          ) >= order;
        const reason = preparation.cancelled ?? lease?.cancelled ?? (revoked ? "Connection was revoked" : undefined);
        if (reason) controller.abort(new RelayError(499, reason));
      };
      const cancellationTimer = setInterval(checkCancellation, 50);
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearInterval(cancellationTimer);
        request.signal.removeEventListener("abort", abort);
        if (admitted !== undefined && this.active.get(admitted) === lease) this.active.delete(admitted);
        this.preparing.delete(order);
        let oldest = Infinity;
        for (const pending of this.preparing.keys()) oldest = Math.min(oldest, pending);
        // Keep completed-turn watermarks only while an earlier request can still finish preflight.
        for (const [key, latest] of this.newest) if (oldest >= latest) this.newest.delete(key);
        for (const [key, barrier] of this.revoked) if (oldest > barrier) this.revoked.delete(key);
      };
      finalize = finish;
      const device = await whileActive(() => this.principal(request, "even"), controller.signal);
      preparation.device = device;
      checkCancellation();
      if (Date.now() >= deadlineAt) controller.abort(new RelayError(504, "Custom Agent request exceeded its deadline"));
      controller.signal.throwIfAborted();
      if (path === "/v1/models" && request.method === "GET")
        return json({ object: "list", data: [{ id: "openclaw", object: "model" }] });
      if (path !== "/v1/chat/completions" || request.method !== "POST") throw new RelayError(405, "Method not allowed");
      const input = chatInput.parse(await whileActive(() => body(request, controller.signal), controller.signal));
      if (!(await whileActive(() => this.options.relay.status(device.owner), controller.signal)).subscribed)
        throw new RelayError(503, "This connection has no active Dot subscription");
      // Authentication may have read a credential before revocation, then waited through body/status I/O.
      const current = await whileActive(() => this.principal(request, "even"), controller.signal);
      if (current.owner !== device.owner || current.id !== device.id)
        throw new RelayError(401, "Connection identity changed");
      checkCancellation();
      controller.signal.throwIfAborted();
      const key = JSON.stringify([device.owner, device.id]);
      if ((this.newest.get(key) ?? 0) > order) throw new RelayError(499, "Replaced by a newer valid question");
      for (const [owner, current] of this.active) {
        if (current.expiresAt <= Date.now()) {
          current.cancelled = "Request deadline expired";
          this.active.delete(owner);
        }
      }
      const previous = this.active.get(device.owner);
      if (previous && previous.expiresAt > Date.now() && previous.deviceId !== device.id) {
        if (!this.options.connectionActive)
          throw new RelayError(409, "A question is already pending on another device");
        const valid = await whileActive(
          () => this.options.connectionActive!(device.owner, previous.deviceId),
          controller.signal,
        );
        if (valid) throw new RelayError(409, "A question is already pending on another device");
        const authenticated = await whileActive(() => this.principal(request, "even"), controller.signal);
        if (authenticated.owner !== device.owner || authenticated.id !== device.id)
          throw new RelayError(401, "Connection identity changed");
        checkCancellation();
        controller.signal.throwIfAborted();
        if ((this.newest.get(key) ?? 0) > order) throw new RelayError(499, "Replaced by a newer valid question");
        if (this.active.get(device.owner) !== previous)
          throw new RelayError(409, "A question is already pending on another device");
      }
      if (previous) previous.cancelled = "Replaced by a newer question";
      if (previous) this.active.delete(device.owner);
      if (this.active.size >= 32) throw new RelayError(429, "Too many pending questions");
      lease = { deviceId: device.id, expiresAt: deadlineAt };
      this.active.set(device.owner, lease);
      this.newest.set(key, order);
      admitted = device.owner;
      const id = crypto.randomUUID();
      let complete = false;
      const turn = async () => {
        try {
          controller.signal.throwIfAborted();
          const submitted = await whileActive(() => {
            const submission = this.options.relay.submit(device, { id, text: input.messages[0].content });
            // Storage operations cannot be aborted. Re-fence only this ID if a late submit outlives its request.
            const settled = () => {
              if (finished && !complete) this.discard(device.owner, id);
            };
            submission.then(settled, settled);
            return submission;
          }, controller.signal);
          if (submitted.status === "failed") throw new RelayError(502, "Dot event delivery failed");
          if (submitted.status === "pending") throw new RelayError(503, "Dot subscription is no longer active");
          while (true) {
            const record = await whileActive(
              () => this.options.store.get(device.owner, "utterance", id),
              controller.signal,
            );
            if (!record) throw new RelayError(410, "Question is no longer available");
            const value = JSON.parse(record.value) as { status: string; reply?: string; deviceId: string };
            if (value.deviceId !== device.id) throw new RelayError(502, "Invalid reply destination");
            if (value.status === "replied" && value.reply?.trim()) {
              // A different isolate can revoke a credential while this request waits for its answer.
              const authorized = await whileActive(() => this.principal(request, "even"), controller.signal);
              if (authorized.owner !== device.owner || authorized.id !== device.id)
                throw new RelayError(401, "Connection identity changed");
              checkCancellation();
              controller.signal.throwIfAborted();
              complete = true;
              return value.reply;
            }
            await pause(this.options.pollMs ?? 100, controller.signal);
          }
        } finally {
          finish();
          if (!complete) this.discard(device.owner, id);
        }
      };
      const metadata = { id: `chatcmpl-${id}`, created: Math.floor(Date.now() / 1000), model: "openclaw" };
      if (!input.stream)
        return json({
          ...metadata,
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: await turn() }, finish_reason: "stop" }],
        });
      const encoder = new TextEncoder();
      let cancelled = false;
      let job: Promise<void> | undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(output) {
          const send = (value: unknown) => {
            if (!cancelled)
              output.enqueue(encoder.encode(`data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`));
          };
          const chunk = (delta: object, finishReason: string | null = null) => ({
            ...metadata,
            object: "chat.completion.chunk",
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          });
          send(chunk({ role: "assistant" }));
          job = (async () => {
            try {
              // MCP supplies whole final text, not model token deltas. Never fabricate intermediate content.
              send(chunk({ content: await turn() }));
              send(chunk({}, "stop"));
              send("[DONE]");
            } catch (error) {
              const { status, message } = errorDetails(error);
              send({ error: { message, type: "custom_agent_error", code: status } });
            } finally {
              if (!cancelled) output.close();
            }
          })();
        },
        async cancel() {
          cancelled = true;
          controller.abort(new RelayError(499, "Stream was cancelled"));
          await job;
        },
      });
      const response = new Response(stream, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
      });
      // The stream owns finalization until it finishes or its reader cancels.
      finalize = () => {};
      return response;
    } catch (error) {
      return failure(error);
    } finally {
      finalize();
    }
  }
  private async mcp(request: Request) {
    const device = await this.principal(request, "dot");
    if (request.headers.has("origin")) throw new RelayError(403, "Browser requests are not accepted on MCP");
    const input = rpcInput.parse(await body(request));
    try {
      if (input.method.startsWith("notifications/")) return new Response(null, { status: 202 });
      if (input.method === "tools/call" && !allowedTools.has((input.params as { name?: string })?.name ?? ""))
        throw new RelayError(400, "Tool is unavailable on this connection");
      const result = await dispatch(this.options.relay, device.owner, input.method, input.params);
      if (input.method === "tools/list") {
        const catalog = result as { tools: { name: string }[] };
        catalog.tools = catalog.tools.filter((tool) => allowedTools.has(tool.name));
      }
      const ordinary =
        input.method === "initialize" || request.headers.get("mcp-protocol-version") === INITIALIZE_PROTOCOL;
      return json({
        jsonrpc: "2.0",
        id: input.id ?? null,
        result: ordinary ? result : { resultType: "complete", ...(result as object) },
      });
    } catch (error) {
      return json({
        jsonrpc: "2.0",
        id: input.id ?? null,
        error: { code: -32603, message: errorDetails(error).message },
      });
    }
  }
}
