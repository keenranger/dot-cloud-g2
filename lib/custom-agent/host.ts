import { env, waitUntil } from "cloudflare:workers";
import { CustomAgentAdapter, type AgentConnection } from "./adapter";
import { RelayError } from "../relay/core";
import { D1Store } from "../relay/store";
import { HeyEvenCredentials } from "./credentials";
import { deviceCors, deviceOptions, failure, runtime } from "../relay/http";

// Existing Dot subscriptions and both supported MCP authentication paths are owner-scoped.
// Preserve that session; use a separate reply destination so existing device polls stay unchanged.
class ExistingDotAdapter extends CustomAgentAdapter {
  protected override scope(connection: AgentConnection) {
    return connection.owner;
  }
}

// One admission controller per actual D1 binding in this isolate, shared by both new routes.
const adapters = new WeakMap<D1Database, CustomAgentAdapter>();
export function revokeHeyEvenWait(owner: string, deviceId?: string) {
  const db = (env as unknown as { DB?: D1Database }).DB;
  if (db) adapters.get(db)?.cancel(owner, deviceId);
}
export async function customAgentHost(request: Request) {
  try {
    const db = (env as unknown as { DB?: D1Database }).DB;
    if (!db) throw new RelayError(503, "Database is not configured");
    let adapter = adapters.get(db);
    if (!adapter) {
      // runtime() supplies the existing signed webhook transport and production credential validator.
      const { relay } = runtime();
      adapter = new ExistingDotAdapter({
        relay,
        store: new D1Store(db),
        // Avoid a busy polling loop while waiting for complete Dot replies.
        pollMs: 2000,
        waitUntil,
        connectionActive: (owner, deviceId) =>
          new HeyEvenCredentials(db).isActive(owner, deviceId.replace(/^custom-agent:/, "")),
        authenticate: async (token, audience) => {
          // Dot writes keep using /mcp or /api/external-mcp with their existing authentication.
          if (audience !== "even") return null;
          const device = await new HeyEvenCredentials(db).authenticate(token);
          return { owner: device.owner, deviceId: `custom-agent:${device.id}`, connectionId: device.id };
        },
      });
      adapters.set(db, adapter);
    }
    return deviceCors(await adapter.handle(request));
  } catch (error) {
    return deviceCors(failure(error));
  }
}

export function customAgentOptions() {
  const response = deviceOptions();
  response.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, x-openclaw-agent-id");
  return response;
}
