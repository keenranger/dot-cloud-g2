import { env } from "cloudflare:workers";
import { Gather, gatherConfiguration, LENS } from "./gather";
import { importPairingSecret } from "./relay/core";
import { D1Store } from "./relay/store";

const deployment = () => {
  const bindings = env as unknown as { LENS_DEPLOYMENT_ORIGIN?: string; GATHER_PROVIDER_ORIGIN?: string };
  return { lensOrigin: bindings.LENS_DEPLOYMENT_ORIGIN, providerOrigin: bindings.GATHER_PROVIDER_ORIGIN };
};
export const gatherConfigurationFor = (origin: string) => gatherConfiguration(origin, deployment());
export function gatherRuntime() {
  const bindings = env as unknown as { DB: D1Database; PAIRING_KEY_ENCRYPTION_KEY?: string };
  const store = new D1Store(bindings.DB);
  const configured = deployment();
  const { provider } = gatherConfiguration(configured.lensOrigin ?? LENS, configured);
  return {
    store,
    gather: new Gather(store, importPairingSecret(bindings.PAIRING_KEY_ENCRYPTION_KEY), fetch, Date.now, provider),
  };
}

/** A keyed fingerprint prevents a stored throttle key from being an offline IP lookup. */
export async function gatherRateKey(source: string) {
  const secret = (env as unknown as { PAIRING_KEY_ENCRYPTION_KEY?: string }).PAIRING_KEY_ENCRYPTION_KEY;
  if (!secret) throw new Error("Connection encryption is not configured");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return Array.from(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("gather-start\n" + source))),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
