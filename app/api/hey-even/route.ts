import { env } from "cloudflare:workers";
import { z } from "zod";
import { HeyEvenCredentials } from "@/lib/custom-agent/credentials";
import { revokeHeyEvenWait } from "@/lib/custom-agent/host";
import { RelayError } from "@/lib/relay/core";
import { failure, json, jsonBody, ownerIdentity, requireSameOrigin } from "@/lib/relay/http";
function credentials() {
  const db = (env as unknown as { DB?: D1Database }).DB;
  if (!db) throw new RelayError(503, "Database is not configured");
  return new HeyEvenCredentials(db);
}
export async function GET(request: Request) {
  try {
    return json({
      connections: await credentials().list(ownerIdentity(request)),
      chatUrl: `${new URL(request.url).origin}/v1/chat/completions`,
    });
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    return json(await credentials().issue(ownerIdentity(request)));
  } catch (error) {
    return failure(error);
  }
}
export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    const owner = ownerIdentity(request);
    const { id } = z
      .object({ id: z.string().uuid() })
      .strict()
      .parse(await jsonBody(request));
    await credentials().revoke(owner, id);
    revokeHeyEvenWait(owner, `custom-agent:${id}`);
    return json({ revoked: true });
  } catch (error) {
    return failure(error);
  }
}
