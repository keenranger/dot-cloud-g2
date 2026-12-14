import {
  OAuthProvider,
  AuthorizationError,
  CimdFetchError,
  authorizationErrorRedirect,
  insufficientScope,
  type OAuthResourceContext,
  type AuthRequest,
} from "@cloudflare/workers-oauth-provider";
import { ACCESS_SCOPE, RELAY_ORIGIN, loginConfig, publicOrigin, type Env } from "./config.ts";
import { exchangeIdentityCode, loginUrl, randomValue } from "./identity.ts";
import { consentPage, escape, pageHeaders } from "./pages.ts";

type Props = { relayToken: string };
type Upstream = { verifier: string; nonce: string; linkCode: string };

async function completeConnection(env: Env, request: AuthRequest, code: string, identity?: string) {
  const exchange = await fetch(`${RELAY_ORIGIN}/api/external-mcp/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!exchange.ok) throw new Error("The glasses connection code expired");
  const linked = (await exchange.json()) as { token?: unknown; subject?: unknown };
  if (
    typeof linked.token !== "string" ||
    !/^mcp_[a-f0-9]{64}$/.test(linked.token) ||
    typeof linked.subject !== "string" ||
    !/^site_[a-f0-9]{64}$/.test(linked.subject)
  )
    throw new Error("Invalid connection");
  return env.OAUTH_PROVIDER.completeAuthorization({
    request,
    userId: identity ? `${identity}|${linked.subject}` : linked.subject,
    scope: request.scope,
    metadata: {},
    props: { relayToken: linked.token } satisfies Props,
    revokeExistingGrants: false,
  });
}

export async function proxyMcp(request: Request, _env: Env, ctx: OAuthResourceContext<Props>) {
  const invalidConnection = () =>
    new Response("The glasses connection expired or was disconnected. Reconnect the plugin.", {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": `Bearer error="invalid_token", resource_metadata="${publicOrigin(_env)}/.well-known/oauth-protected-resource/mcp"`,
      },
    });
  if (!ctx.auth.scope.includes(ACCESS_SCOPE)) return insufficientScope(ctx.auth, [ACCESS_SCOPE]);
  if (request.headers.has("origin")) return new Response("Browser requests are not accepted", { status: 403 });
  if (new URL(request.url).pathname !== "/mcp") return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!/^mcp_[a-f0-9]{64}$/.test(ctx.props.relayToken ?? "")) return invalidConnection();
  // Do not forward client cookies, arbitrary headers, or any client-supplied Sites identity.
  const headers = new Headers({
    Authorization: `Bearer ${ctx.props.relayToken}`,
    "Content-Type": request.headers.get("content-type") ?? "",
  });
  const protocol = request.headers.get("mcp-protocol-version");
  if (protocol) headers.set("MCP-Protocol-Version", protocol);
  const response = await fetch(`${RELAY_ORIGIN}/api/external-mcp`, {
    method: "POST",
    headers,
    body: request.body,
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 401) return invalidConnection();
  return new Response(response.body, {
    status: response.status,
    headers: {
      "Content-Type": response.headers.get("content-type") ?? "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export async function handleAuthorization(request: Request, env: Env) {
  const url = new URL(request.url);
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (url.pathname === "/authorize" && request.method === "GET") {
      const original = await oauth.parseAuthRequest(request);
      if (
        !original.scope.includes(ACCESS_SCOPE) ||
        original.scope.some((s) => ![ACCESS_SCOPE, "offline_access"].includes(s))
      )
        throw new AuthorizationError("invalid_scope", { description: "Request the glasses connection permission" });
      const description = await oauth.describeConsent(original);
      const consent = await oauth.beginConsent(original);
      const headers = pageHeaders();
      consent.headers.forEach((value, name) => {
        if (!headers.has(name)) headers.set(name, value);
      });
      const label = !env.LOGIN_PROVIDER || env.LOGIN_PROVIDER === "site" ? null : loginConfig(env).label;
      return new Response(consentPage(description, consent.handle, label), { headers });
    }
    if (url.pathname === "/authorize" && request.method === "POST") {
      if (request.headers.get("origin") !== publicOrigin(env)) return new Response("Invalid origin", { status: 403 });
      if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
        return new Response("Use the connection form", { status: 415 });
      const form = await request.formData();
      const handle = String(form.get("handle") ?? "");
      if (form.get("decision") !== "approve") {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const code = String(form.get("code") ?? "").trim();
      if (!/^link_[a-f0-9]{64}$/.test(code))
        return new Response("Create and paste a current external connection code from your glasses settings.", {
          status: 400,
          headers: pageHeaders(),
        });
      const approved = await oauth.approveConsent(request, handle);
      // The Site's native Sign in with ChatGPT already authenticated the user who issued this code.
      // This exchanges our own single-use delegation proof, not a Sites/OpenAI client ID or ID token.
      if (!env.LOGIN_PROVIDER || env.LOGIN_PROVIDER === "site") {
        try {
          const completed = await completeConnection(env, approved.request, code);
          approved.headers.set("Location", completed.redirectTo);
          return new Response(null, { status: 302, headers: approved.headers });
        } catch {
          const headers = pageHeaders();
          approved.headers.forEach((value, name) => {
            if (!headers.has(name)) headers.set(name, value);
          });
          return new Response(
            "Glasses linking failed. Start again with a fresh external connection code from your signed-in glasses settings.",
            { status: 400, headers },
          );
        }
      }
      const verifier = randomValue(),
        nonce = randomValue();
      const upstream = await oauth.beginUpstream(approved.request, {
        data: { verifier, nonce, linkCode: code },
        headers: approved.headers,
      });
      upstream.headers.set("Location", await loginUrl(env, upstream.state, verifier, nonce));
      return new Response(null, { status: 302, headers: upstream.headers });
    }
    if (url.pathname === "/login/callback" && request.method === "GET") {
      const resumed = await oauth.finishUpstream<Upstream>(request);
      if (url.searchParams.has("error")) {
        resumed.headers.set("Location", authorizationErrorRedirect(resumed.request, "access_denied"));
        return new Response(null, { status: 302, headers: resumed.headers });
      }
      try {
        const code = url.searchParams.get("code");
        if (!code || !resumed.data) throw new Error("Missing sign-in transaction");
        const userId = await exchangeIdentityCode(code, resumed.data.verifier, resumed.data.nonce, env);
        const completed = await completeConnection(env, resumed.request, resumed.data.linkCode, userId);
        resumed.headers.set("Location", completed.redirectTo);
        return new Response(null, { status: 302, headers: resumed.headers });
      } catch {
        // Clear the transaction cookie on provider, linking, and storage failures without exposing codes or tokens.
        const headers = pageHeaders();
        resumed.headers.forEach((value, name) => {
          if (!headers.has(name)) headers.set(name, value);
        });
        return new Response(
          "Sign-in or glasses linking failed. Start the plugin connection again with a new external connection code.",
          { status: 400, headers },
        );
      }
    }
    if (url.pathname === "/" && request.method === "GET")
      return new Response(
        `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dots Lens public connection</title><main><h1>Connect your own Dot and G2</h1><p>In ChatGPT on the web, create a custom MCP plugin using <code>${escape(publicOrigin(env))}/mcp</code> and OAuth. Each user signs in and authorizes their own glasses account. Account and workspace restrictions still apply.</p><p><a href="${RELAY_ORIGIN}">Open glasses settings</a> to make an external connection code.</p></main></html>`,
        { headers: pageHeaders() },
      );
    return new Response("Not found", { status: 404 });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
    if (error instanceof AuthorizationError || error instanceof CimdFetchError)
      return new Response("This connection could not be verified or has expired. Start again from your plugin.", {
        status: 400,
        headers: pageHeaders(),
      });
    return new Response("Connection service is temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    try {
      const origin = publicOrigin(env);
      if (env.LOGIN_PROVIDER && env.LOGIN_PROVIDER !== "site") loginConfig(env);
      if (new URL(request.url).origin !== origin) return new Response("Invalid origin", { status: 400 });
      if (request.method === "POST") {
        if (Number(request.headers.get("content-length")) > 32_768)
          return new Response("Request too large", { status: 413 });
        const reader = request.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader)
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > 32_768) return new Response("Request too large", { status: 413 });
              chunks.push(value);
            }
          } finally {
            await reader.cancel().catch(() => {});
          }
        const body = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          body.set(chunk, offset);
          offset += chunk.byteLength;
        }
        request = new Request(request, { body });
      }
      const provider = new OAuthProvider<Env>({
        apiRoute: "/mcp",
        apiHandler: {
          fetch: (req, bindings, context) => proxyMcp(req, bindings, context as OAuthResourceContext<Props>),
        },
        defaultHandler: { fetch: handleAuthorization },
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/oauth/token",
        clientRegistrationEndpoint: "/oauth/register",
        clientIdMetadataDocumentEnabled: true,
        scopesSupported: [ACCESS_SCOPE, "offline_access"],
        requiredScopes: [ACCESS_SCOPE],
        accessTokenTTL: 3600,
        refreshTokenTTL: 30 * 86_400,
        resourceMetadata: {
          resource: `${origin}/mcp`,
          authorization_servers: [origin],
          resource_name: "Dots Lens for G2",
        },
      });
      return await provider.fetch(request, env, ctx);
    } catch {
      return new Response("External MCP is not configured or temporarily unavailable", {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    }
  },
};
