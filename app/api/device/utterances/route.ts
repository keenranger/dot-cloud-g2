import { waitUntil } from "cloudflare:workers";
import { deviceIdentity, failure, json, jsonBody, runtime, deviceCors, deviceOptions } from "@/lib/relay/http";
import { gatherRuntime } from "@/lib/gather-runtime";
export async function POST(request: Request) {
  try {
    const { relay } = runtime();
    const device = await deviceIdentity(request, relay);
    const input = await jsonBody(request);
    const submission = device.owner.startsWith("gather:")
      ? gatherRuntime().gather.submit(device, input, relay)
      : relay.submit(device, input);
    if (device.owner.startsWith("gather:")) waitUntil(submission.catch(() => {}));
    return deviceCors(json(await submission));
  } catch (error) {
    return deviceCors(failure(error));
  }
}

export const OPTIONS = deviceOptions;
