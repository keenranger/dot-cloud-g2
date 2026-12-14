import { connectCopy } from "@/app/i18n/external-connect";
import { langTag, resolveLocale } from "@/lib/locale";
import { externalConnections, externalOrigin } from "@/lib/relay/external";
import { RelayError } from "@/lib/relay/core";
import { boundedBody, failure, ownerIdentity, requireSameOrigin } from "@/lib/relay/http";
import { chatGPTSignInPath } from "@/lib/site-auth-paths";

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const style =
  "body{font:16px/1.7 system-ui;color:#18352a;background:#f5f8f4;margin:3rem auto;padding:0 1.25rem;max-width:38rem}main{background:white;padding:1.5rem;border-radius:1rem}h1{line-height:1.3}.button{display:inline-block;color:inherit;text-decoration:none}button,.button{font:inherit;padding:.8rem 1rem;margin:.5rem .7rem .5rem 0;border:1px solid #345f45;border-radius:.5rem;background:#edf5e8;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #345f45;outline-offset:3px}p{overflow-wrap:anywhere}";

function context(request: Request, params: URLSearchParams) {
  const origin = externalOrigin();
  if (!origin) throw new RelayError(503, "External MCP is not configured");
  const state = params.get("state") ?? "",
    challenge = params.get("challenge") ?? "";
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
    [...params.keys()].some(
      (key) => !["state", "challenge", "lang", "decision"].includes(key) || params.getAll(key).length !== 1,
    )
  )
    throw new RelayError(400, "Invalid connection request. Start again from ChatGPT.");
  const locale = resolveLocale({ query: params.get("lang"), acceptLanguage: request.headers.get("accept-language") });
  return { origin, state, challenge, locale };
}

function headers(origin: string) {
  return new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${origin}; frame-ancestors 'none'; base-uri 'none'`,
    "X-Frame-Options": "DENY",
    // Forms need their same-origin Origin header; cross-origin navigation still sends no referrer.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const flow = context(request, url.searchParams);
    const t = connectCopy[flow.locale];
    if (!request.headers.get("oai-authenticated-user-id") || !request.headers.get("oai-authenticated-user-email")) {
      const signIn = chatGPTSignInPath(`${url.pathname}${url.search}`);
      return new Response(
        `<!doctype html><html lang="${langTag(flow.locale)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(t.title)}</title><style>${style}</style><main><h1>${escape(t.title)}</h1><p>${escape(t.body)}</p><p>${escape(t.next)}</p><a class="button" href="${escape(signIn)}" target="_top">${escape(t.signIn)}</a></main></html>`,
        { headers: headers(flow.origin) },
      );
    }
    ownerIdentity(request);
    return new Response(
      `<!doctype html><html lang="${langTag(flow.locale)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(t.title)}</title><style>${style}</style><main><h1>${escape(t.title)}</h1><p>${escape(t.account)}: <strong>${escape(request.headers.get("oai-authenticated-user-email")!)}</strong></p><p>${escape(t.body)}</p><p>${escape(t.warning)}</p><p>${escape(t.next)}</p><form method="post" action="/connect/external"><input type="hidden" name="state" value="${flow.state}"><input type="hidden" name="challenge" value="${flow.challenge}"><input type="hidden" name="lang" value="${flow.locale}"><button name="decision" value="approve">${escape(t.approve)}</button><button name="decision" value="deny">${escape(t.deny)}</button></form></main></html>`,
      { headers: headers(flow.origin) },
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const owner = ownerIdentity(request);
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/x-www-form-urlencoded")
      throw new RelayError(415, "Use the connection form");
    const params = new URLSearchParams(new TextDecoder().decode(await boundedBody(request, 4096)));
    const flow = context(request, params);
    if (!["approve", "deny"].includes(params.get("decision") ?? ""))
      throw new RelayError(400, "Choose connect or cancel");
    // The callback is operator-configured, never supplied by a browser or another client.
    const callback = new URL("/site/callback", flow.origin);
    callback.searchParams.set("state", flow.state);
    if (params.get("decision") === "deny") callback.searchParams.set("error", "access_denied");
    else callback.searchParams.set("code", (await externalConnections().issue(owner, flow.challenge)).code);
    const responseHeaders = headers(flow.origin);
    responseHeaders.set("Location", callback.toString());
    return new Response(null, { status: 303, headers: responseHeaders });
  } catch (error) {
    return failure(error);
  }
}
