// Synthetic loopback workerd harness only; never included in application routing.
import * as credentials from "../../app/api/hey-even/route";
import { customAgentHost } from "../../lib/custom-agent/host";
import { POST as mcp } from "../../app/mcp/route";
import { POST as revoke } from "../../app/api/devices/revoke/route";
import { GET as messages } from "../../app/api/device/messages/route";
import { GET as status } from "../../app/api/status/route";
import { GET as pairing } from "../../app/api/pairing/route";
import { HeyEvenCredentials } from "../../lib/custom-agent/credentials";
const arrivals: string[] = [];
const authenticate = HeyEvenCredentials.prototype.authenticate;
HeyEvenCredentials.prototype.authenticate = async function (token: string) {
  const device = await authenticate.call(this, token);
  arrivals.push("authenticated");
  return device;
};
export default {
  async fetch(request: Request) {
    const path = new URL(request.url).pathname;
    if (path === "/__fixture-arrivals") return Response.json(arrivals);
    const arrival = request.headers.get("x-fixture-arrival");
    if (arrival) arrivals.push(arrival);
    if (path === "/api/hey-even") {
      if (request.method === "GET") return credentials.GET(request);
      if (request.method === "POST") return credentials.POST(request);
      if (request.method === "DELETE") return credentials.DELETE(request);
    }
    if (path === "/mcp") return mcp(request);
    if (path === "/api/devices/revoke") return revoke(request);
    if (path === "/api/device/messages") return messages(request);
    if (path === "/api/status") return status(request);
    if (path === "/api/pairing") return pairing(request);
    return customAgentHost(request);
  },
};
