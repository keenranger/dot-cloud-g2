import { env } from "cloudflare:workers";
import { recentHeyEvenTiming } from "@/lib/custom-agent/timing";
import { RelayError } from "@/lib/relay/core";
import { failure, json, ownerIdentity } from "@/lib/relay/http";

export async function GET(request: Request) {
  try {
    const owner = ownerIdentity(request);
    const db = (env as unknown as { DB?: D1Database }).DB;
    if (!db) throw new RelayError(503, "Database is not configured");
    return json({ timing: await recentHeyEvenTiming(db, owner) });
  } catch (error) {
    return failure(error);
  }
}
