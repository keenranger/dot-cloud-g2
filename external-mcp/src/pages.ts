import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { connectionFrame } from "../../lib/connection-page.ts";
import { RELAY_ORIGIN } from "./config.ts";

export const escape = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function connectionPage(origin: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dots Lens public connection</title>
${connectionFrame}
<main><h1>Connect your own Dot and G2</h1>
<p>In ChatGPT on the web, create a custom MCP plugin using <code>${escape(origin)}/mcp</code> and OAuth. Continue to your glasses account, sign in with ChatGPT if needed, and approve. You return to ChatGPT automatically, with no connection code to copy. Account and workspace restrictions still apply.</p>
<a class="button" href="${RELAY_ORIGIN}">Open glasses settings</a></main></html>`;
}

export function consentPage(details: ConsentDescription, handle: string, provider: string | null) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Dots Lens for G2</title>
${connectionFrame}
<main><h1>Connect your own G2</h1>
<p>Allow <strong>${escape(details.clientName)}</strong> to read your pending questions, subscribe to new questions, send replies or messages to your glasses, and apply the existing retention policy?</p>
<p class="details">${details.clientDomain ? `Client domain: <strong>${escape(details.clientDomain)}</strong>.` : "This client's name is self-declared."} Access returns to <strong>${escape(details.redirectHost)}</strong>.</p>
${details.redirectIsLoopback ? "<p><strong>This gives access to an app on your computer. Continue only if you started this connection.</strong></p>" : ""}
<p>Permissions: ${details.scope.map(escape).join(", ")}</p>
<p>${provider ? `Open <a href="${RELAY_ORIGIN}" target="_blank" rel="noopener noreferrer">your glasses settings</a>, sign in with ChatGPT, and create a one-time external connection code. This is separate from the glasses pairing key.` : "Continue to your glasses account and sign in with ChatGPT if needed. After you approve, you return automatically. No connection code to copy."} Each glasses account currently supports one Dot subscription; a new subscription can replace its existing Dot subscription.</p>
<form method="post" action="/authorize"><input type="hidden" name="handle" value="${escape(handle)}">
${provider ? '<label for="code">One-time external connection code</label><input id="code" name="code" required autocomplete="off" spellcheck="false" maxlength="69">' : ""}
<button name="decision" value="approve"${provider === "ChatGPT" ? " data-oai-siwc-button" : ""}>${provider ? `Allow and continue with ${escape(provider)}` : "Continue to my glasses account"}</button>
<button name="decision" value="deny" formnovalidate>Deny</button></form>
<p class="note">Access expires after 90 days. You can stop access and future voice-question events at any time using Disconnect external connections in your glasses settings. Removing the plugin in ChatGPT alone may leave an existing event subscription until its expiry.</p></main></html>`;
}
export function pageHeaders(formDestinations: string[] = []) {
  // Only use the OAuth provider's already validated callback or our configured login provider.
  const destinations = [
    RELAY_ORIGIN,
    ...formDestinations.map((uri) => new URL(uri).origin).filter((origin) => origin !== "null"),
  ];
  return new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${destinations.join(" ")}; frame-ancestors 'none'; base-uri 'none'`,
    "X-Frame-Options": "DENY",
    // no-referrer makes navigation-mode form POSTs send Origin:null in browsers.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
}

export function returnToClient(redirectTo: string, transactionHeaders: Headers) {
  // End the Site form's redirect chain before navigating to the validated client's origin.
  // Chrome/Safari otherwise apply the Site's form-action policy to that final navigation too.
  const headers = pageHeaders();
  headers.set("Referrer-Policy", "no-referrer");
  transactionHeaders.forEach((value, name) => {
    if (!headers.has(name) && name !== "location") headers.set(name, value);
  });
  const destination = escape(redirectTo);
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=${destination}"><title>Returning to ChatGPT</title>
${connectionFrame}
<main><h1>Returning to ChatGPT…</h1>
<p role="status">Your connection request is ready. You will return automatically.</p>
<a class="button" href="${destination}">Continue to ChatGPT</a></main></html>`,
    { headers },
  );
}
