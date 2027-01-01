import { sessionOwner } from "@/lib/gather";
import { gatherRuntime, gatherRateKey, gatherConfigurationFor } from "@/lib/gather-runtime";
import { hash, randomSecret, RelayError } from "@/lib/relay/core";
import { failure, json, jsonBody, requireSameOrigin, runtime } from "@/lib/relay/http";

const cookie = (request: Request, name: string) =>
  request.headers
    .get("cookie")
    ?.split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(name + "="))
    ?.slice(name.length + 1);
function redirect(path: string, name?: string, value = "", maxAge = 0) {
  const headers = new Headers({ Location: path, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  if (name) headers.set("Set-Cookie", `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
  return new Response(null, { status: 303, headers });
}
export async function GET(request: Request, context: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await context.params;
    const { client, callback, provider } = gatherConfigurationFor(new URL(request.url).origin);
    if (action === "configuration") return json({ app: provider + "/app" });
    if (action === "client")
      return json({
        client_id: client,
        client_name: "Dots Lens for G2",
        client_uri: new URL(request.url).origin,
        redirect_uris: [callback],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      });
    const { gather, store } = gatherRuntime();
    if (action === "callback") {
      const url = new URL(request.url),
        state = url.searchParams.get("state"),
        browser = cookie(request, "__Host-lens_gather_flow");
      if (!state || state !== browser || !/^[a-f0-9]{64}$/.test(state))
        throw new RelayError(400, "Start Gather sign-in again");
      const row = await store.get("gather-oauth", "transaction", await hash(state));
      if (
        !row ||
        (row.expires_at ?? 0) <= Date.now() ||
        !(await store.compareAndDelete(row.owner, row.kind, row.id, row.value))
      )
        throw new RelayError(400, "Sign-in expired; start again");
      const transaction = await gather.open<{ verifier: string; client: string }>(state, row.value);
      if (transaction.client !== client) throw new RelayError(400, "Wrong OAuth host");
      const { verifier } = transaction;
      const previous = cookie(request, "__Host-lens_gather_session");
      if (previous && (await store.get(await sessionOwner(previous), "gather", "session")))
        throw new RelayError(409, "Disconnect your existing Lens connection before signing in again");
      const code = url.searchParams.get("code");
      if (!code || url.searchParams.has("error")) return redirect("/gather?denied=1", "__Host-lens_gather_flow");
      const response = await fetch(provider + "/token", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: client,
          redirect_uri: callback,
          code_verifier: verifier,
          resource: provider + "/mcp",
        }),
      });
      if (!response.ok) throw new RelayError(400, "Gather sign-in failed; start again");
      const session = randomSecret();
      await gather.connect(await sessionOwner(session), await response.json(), client, provider);
      return redirect("/gather", "__Host-lens_gather_session", session, 30 * 86400);
    }
    const session = cookie(request, "__Host-lens_gather_session");
    if (!session || !/^[a-f0-9]{64}$/.test(session)) throw new RelayError(401, "Sign in to Gather");
    const owner = await sessionOwner(session);
    if (action === "session") {
      await gather.session(owner);
      return json({ connected: true, connection: owner.slice(-12) });
    }
    if (action === "agents") {
      const agents = await gather.agents(owner),
        { value } = await gather.session(owner);
      return json({ agents, selected: value.agent ?? null });
    }
    throw new RelayError(404, "Not found");
  } catch (error) {
    if (
      new URL(request.url).pathname.endsWith("/callback") ||
      request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")
    )
      return redirect(
        "/gather?error=" + (error instanceof RelayError && error.status === 409 ? "disconnect-first" : "connection"),
      );
    return failure(error);
  }
}
export async function POST(request: Request, context: { params: Promise<{ action: string }> }) {
  try {
    requireSameOrigin(request);
    const { action } = await context.params;
    const { client, callback, provider } = gatherConfigurationFor(new URL(request.url).origin);
    const { gather, store } = gatherRuntime();
    if (action === "start") {
      const previous = cookie(request, "__Host-lens_gather_session");
      if (previous && (await store.get(await sessionOwner(previous), "gather", "session")))
        throw new RelayError(409, "Disconnect your existing Lens connection before signing in again");
      if (
        !(await store.rateLimit(
          "gather-oauth",
          "start",
          await gatherRateKey(
            request.headers.get("cf-connecting-ip") ?? cookie(request, "__Host-lens_gather_flow") ?? randomSecret(),
          ),
          Date.now(),
          10,
          60000,
        ))
      )
        throw new RelayError(429, "Try signing in later");
      const expired = (await store.list("gather-oauth", "transaction"))
        .filter((row) => (row.expires_at ?? 0) <= Date.now())
        .slice(0, 20);
      for (const row of expired) await store.compareAndDelete(row.owner, row.kind, row.id, row.value);
      const state = randomSecret(),
        verifier = randomSecret();
      await store.put({
        owner: "gather-oauth",
        kind: "transaction",
        id: await hash(state),
        value: await gather.seal(state, { verifier, client }),
        expires_at: Date.now() + 5 * 60000,
      });
      const challenge = btoa(
        String.fromCharCode(
          ...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
        ),
      )
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
      const url = new URL(provider + "/auth");
      url.search = new URLSearchParams({
        client_id: client,
        redirect_uri: callback,
        response_type: "code",
        scope: "openid offline_access nodes:read jobs:submit jobs:read",
        resource: provider + "/mcp",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString();
      return redirect(url.toString(), "__Host-lens_gather_flow", state, 300);
    }
    const session = cookie(request, "__Host-lens_gather_session");
    if (!session || !/^[a-f0-9]{64}$/.test(session)) throw new RelayError(401, "Sign in to Gather");
    const owner = await sessionOwner(session);
    if (action !== "disconnect") await gather.session(owner);
    const { relay } = runtime();
    if (action === "select") {
      const body = await jsonBody(request);
      await gather.select(owner, body.agentId);
      return json({ selected: body.agentId });
    }
    if (action === "pairing") return json(await relay.pairing(owner));
    if (action === "erase") return json(await gather.erase(owner, relay));
    if (action === "recover") return json(await gather.recover(owner));
    if (action === "disconnect") {
      if (!(await store.get(owner, "gather", "session"))) throw new RelayError(401, "No local connection");
      const input = request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")
        ? Object.fromEntries(await request.formData())
        : await jsonBody(request);
      if (!["keep", "erase"].includes(input.retention) || input.confirm !== "disconnect")
        throw new RelayError(409, "Choose retention and confirm disconnect");
      // The unguessable host cookie proves ownership of this local record even after a sealing-key change.
      const result = await gather.disconnect(owner, relay, input.retention === "erase");
      return redirect(
        "/gather?disconnected=" + result.remoteRevocation + "&retention=" + input.retention,
        "__Host-lens_gather_session",
      );
    }
    throw new RelayError(404, "Not found");
  } catch (error) {
    if (
      new URL(request.url).pathname.endsWith("/callback") ||
      request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")
    )
      return redirect(
        "/gather?error=" + (error instanceof RelayError && error.status === 409 ? "disconnect-first" : "connection"),
      );
    return failure(error);
  }
}
