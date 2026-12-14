import { failure, ownerIdentity } from "@/lib/relay/http";
import { executeMcp } from "@/lib/relay/mcp-http";
export async function POST(request: Request) {
  try {
    return await executeMcp(request, ownerIdentity(request));
  } catch (error) {
    return failure(error);
  }
}
