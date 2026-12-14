import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export const RELAY_ORIGIN = "https://hey-dots-g2.keenranger.chatgpt.site";
export const ACCESS_SCOPE = "g2:connect";
export interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  PUBLIC_ORIGIN: string;
  LOGIN_PROVIDER?: "site" | "google" | "chatgpt";
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  OPENAI_CLIENT_ID?: string;
  OPENAI_CLIENT_SECRET?: string;
  OPENAI_TOKEN_AUTH_METHOD?: "none" | "client_secret_basic";
}

export function publicOrigin(env: Env) {
  const url = new URL(env.PUBLIC_ORIGIN);
  if (
    url.protocol !== "https:" ||
    url.origin !== env.PUBLIC_ORIGIN ||
    url.username ||
    url.password ||
    !url.hostname.includes(".") ||
    url.hostname.endsWith(".local") ||
    /^[\d.:\[\]]+$/.test(url.hostname)
  )
    throw new Error("Configure the deployed public HTTPS origin");
  return url.origin;
}

export function loginConfig(env: Env) {
  if (
    env.LOGIN_PROVIDER &&
    env.LOGIN_PROVIDER !== "site" &&
    env.LOGIN_PROVIDER !== "google" &&
    env.LOGIN_PROVIDER !== "chatgpt"
  )
    throw new Error("Unsupported login provider");
  const chatgpt = env.LOGIN_PROVIDER === "chatgpt";
  const clientId = chatgpt ? env.OPENAI_CLIENT_ID : env.GOOGLE_CLIENT_ID;
  const secret = chatgpt ? env.OPENAI_CLIENT_SECRET : env.GOOGLE_CLIENT_SECRET;
  const method = chatgpt ? (env.OPENAI_TOKEN_AUTH_METHOD ?? "none") : "client_secret_post";
  if (
    !clientId ||
    (!chatgpt && !secret) ||
    (method === "client_secret_basic" && !secret) ||
    !["none", "client_secret_basic", "client_secret_post"].includes(method)
  )
    throw new Error("Configure a registered login client");
  return {
    label: chatgpt ? "ChatGPT" : "Google",
    provider: chatgpt ? "chatgpt" : "google",
    issuer: chatgpt ? "https://auth.openai.com" : "https://accounts.google.com",
    authorization: chatgpt
      ? "https://auth.openai.com/api/accounts/authorize"
      : "https://accounts.google.com/o/oauth2/v2/auth",
    token: chatgpt ? "https://auth.openai.com/api/accounts/oauth/token" : "https://oauth2.googleapis.com/token",
    jwks: chatgpt ? "https://auth.openai.com/.well-known/jwks.json" : "https://www.googleapis.com/oauth2/v3/certs",
    clientId,
    secret,
    method,
    callback: `${publicOrigin(env)}/login/callback`,
  };
}
