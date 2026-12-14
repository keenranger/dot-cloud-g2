import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { loginConfig, type Env } from "./config.ts";

const keySets = new Map<string, JWTVerifyGetKey>();
export function randomValue() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
export async function s256(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
export async function loginUrl(env: Env, state: string, verifier: string, nonce: string) {
  const config = loginConfig(env);
  const url = new URL(config.authorization);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.callback,
    response_type: "code",
    scope: "openid",
    state,
    nonce,
    code_challenge: await s256(verifier),
    code_challenge_method: "S256",
  }).toString();
  return url.toString();
}
export async function verifyIdentity(idToken: string, nonce: string, env: Env, key?: JWTVerifyGetKey) {
  const config = loginConfig(env);
  let jwks = key ?? keySets.get(config.jwks);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(config.jwks), { timeoutDuration: 10_000 });
    keySets.set(config.jwks, jwks);
  }
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: config.issuer,
    audience: config.clientId,
    requiredClaims: ["sub", "exp", "iat", "nonce"],
    algorithms: ["RS256"],
    clockTolerance: 5,
  });
  if (payload.nonce !== nonce || typeof payload.sub !== "string" || !payload.sub)
    throw new Error("Identity could not be verified");
  // No email matching: a Site-issued code independently proves the glasses account's ownership.
  return encodeURIComponent(`${config.issuer}|${config.clientId}|${payload.sub}`);
}
export async function exchangeIdentityCode(code: string, verifier: string, nonce: string, env: Env) {
  const config = loginConfig(env);
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: config.clientId,
    redirect_uri: config.callback,
    code_verifier: verifier,
  });
  if (config.method === "client_secret_post") body.set("client_secret", config.secret!);
  if (config.method === "client_secret_basic") {
    const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
    headers.Authorization = `Basic ${btoa(`${encode(config.clientId)}:${encode(config.secret!)}`)}`;
  }
  const response = await fetch(config.token, {
    method: "POST",
    headers,
    body,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Sign-in could not be completed");
  const tokens = (await response.json()) as { id_token?: unknown };
  if (typeof tokens.id_token !== "string") throw new Error("Sign-in did not return an identity token");
  return verifyIdentity(tokens.id_token, nonce, env);
}
