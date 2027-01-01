import { z } from "zod";
import { revokeHeyEvenWait } from "@/lib/custom-agent/host";
import { failure, json, jsonBody, ownerIdentity, runtime, requireSameOrigin } from "@/lib/relay/http";
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const owner = ownerIdentity(request);
    const input = z
      .union([z.object({ deviceId: z.string().uuid() }).strict(), z.object({ all: z.literal(true) }).strict()])
      .parse(await jsonBody(request));
    const result = await runtime().relay.revoke(owner, "deviceId" in input ? input.deviceId : undefined);
    if ("all" in input) revokeHeyEvenWait(owner);
    return json(result);
  } catch (error) {
    return failure(error);
  }
}
