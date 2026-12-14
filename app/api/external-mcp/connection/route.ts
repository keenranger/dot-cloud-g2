import { externalConnections, externalOrigin } from "@/lib/relay/external";
import { failure, json, ownerIdentity, requireSameOrigin } from "@/lib/relay/http";

export async function GET(request: Request) {
  try {
    const owner = ownerIdentity(request);
    return json(externalOrigin() ? await externalConnections().state(owner) : { configured: false });
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    return json(await externalConnections().issue(ownerIdentity(request)));
  } catch (error) {
    return failure(error);
  }
}
export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    return json(await externalConnections().revoke(ownerIdentity(request)));
  } catch (error) {
    return failure(error);
  }
}
