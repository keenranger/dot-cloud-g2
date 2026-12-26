import { waitUntil } from "cloudflare:workers";
import { deviceIdentity, failure, json, runtime, deviceCors, deviceOptions } from "@/lib/relay/http";
import { gatherRuntime } from "@/lib/gather-runtime";
export async function GET(request: Request) {
  try {
    const { relay } = runtime();
    const device = await deviceIdentity(request, relay);
    if (device.owner.startsWith("gather:")) {
      const { gather } = gatherRuntime();
      await gather.session(device.owner);
      await gather.expire(device);
      const snapshot = await relay.poll(device);
      waitUntil(gather.progress(device, relay, true).catch(() => {}));
      return deviceCors(json({ ...snapshot, poll_after_ms: 20000, gather_status: await gather.status(device) }));
    }
    return deviceCors(json(await relay.poll(device, waitUntil)));
  } catch (error) {
    return deviceCors(failure(error));
  }
}

export const OPTIONS = deviceOptions;
