import { z } from "zod";
import { RelayError } from "@/lib/relay/core";
import { externalConnections } from "@/lib/relay/external";
import { failure, json, jsonBody } from "@/lib/relay/http";
export async function POST(request: Request) {
  try {
    if (request.headers.has("origin")) throw new RelayError(403, "Use the authorized MCP connection flow");
    const input = z
      .object({ code: z.string().max(80), verifier: z.string().max(128).optional() })
      .strict()
      .parse(await jsonBody(request));
    return json(await externalConnections().exchange(input.code, input.verifier));
  } catch (error) {
    return failure(error);
  }
}
