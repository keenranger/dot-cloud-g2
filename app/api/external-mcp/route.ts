import { RelayError } from "@/lib/relay/core";
import { externalConnections } from "@/lib/relay/external";
import { failure } from "@/lib/relay/http";
import { executeMcp } from "@/lib/relay/mcp-http";
export async function POST(request: Request) {
  try {
    if (request.headers.has("origin")) throw new RelayError(403, "Browser requests are not accepted on MCP");
    const identity = await externalConnections().authenticate(request);
    return await executeMcp(request, identity.owner, identity.grant);
  } catch (error) {
    return failure(error);
  }
}
