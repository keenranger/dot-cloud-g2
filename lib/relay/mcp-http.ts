import { z } from "zod";
import { CallbackEndpointError, RelayError } from "@/lib/relay/core";
import { dispatch, INITIALIZE_PROTOCOL } from "@/lib/relay/mcp";
import { failure, json, jsonBody, runtime } from "@/lib/relay/http";
export async function executeMcp(request: Request, owner: string, externalGrant?: string) {
  let id: string | number | null = null;
  try {
    if (request.headers.has("origin")) throw new RelayError(403, "Browser requests are not accepted on MCP");
    const input = z
      .object({
        jsonrpc: z.literal("2.0"),
        id: z.union([z.string().max(256), z.number().finite(), z.null()]).optional(),
        method: z.string().max(128),
        params: z.unknown().optional(),
      })
      .strict()
      .parse(await jsonBody(request));
    id = input.id ?? null;
    const { relay, apiKey } = runtime();
    if (input.method.startsWith("notifications/")) return new Response(null, { status: 202 });
    const result = (await dispatch(relay, owner, input.method, input.params, !!apiKey, externalGrant)) as object;
    const ordinaryClient =
      input.method === "initialize" || request.headers.get("mcp-protocol-version") === INITIALIZE_PROTOCOL;
    // Sites 2026-07-28 requires resultType; initialize-based clients use the ordinary result envelope.
    return json({ jsonrpc: "2.0", id, result: ordinaryClient ? result : { resultType: "complete", ...result } });
  } catch (error) {
    if (error instanceof RelayError && error.status === 401) return failure(error);
    if (error instanceof CallbackEndpointError)
      return json({
        jsonrpc: "2.0",
        id,
        error: { code: -32015, message: error.message, data: { reason: error.reason } },
      });
    const code =
      error instanceof RelayError && error.status === 404
        ? -32601
        : error instanceof z.ZodError || (error instanceof RelayError && error.status === 400)
          ? -32602
          : -32603;
    return json({
      jsonrpc: "2.0",
      id,
      error: {
        code,
        message:
          error instanceof RelayError
            ? error.message
            : code === -32602
              ? "Invalid request parameters"
              : "Request could not be completed",
      },
    });
  }
}
