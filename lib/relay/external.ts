import { env } from "cloudflare:workers";
import { hash, randomSecret, RelayError } from "./core";
import { D1Store } from "./store";

const CODE_MS = 10 * 60_000;
const GRANT_MS = 90 * 86_400_000;
export const EXTERNAL_GRANT_KIND = "external-mcp-token";

export function externalOrigin(): string | null {
  const raw = (env as unknown as { EXTERNAL_MCP_ORIGIN?: string }).EXTERNAL_MCP_ORIGIN;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.origin !== raw ||
      url.username ||
      url.password ||
      !url.hostname.includes(".") ||
      url.hostname.endsWith(".local") ||
      /^[\d.:\[\]]+$/.test(url.hostname)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export class ExternalConnections {
  private db: D1Database;
  private audience: string;
  private now: () => number;
  constructor(db: D1Database, audience: string, now: () => number = Date.now) {
    this.db = db;
    this.audience = audience;
    this.now = now;
  }

  async state(owner: string) {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS count FROM relay_records WHERE owner = ? AND kind = ? AND expires_at > ?")
      .bind(owner, EXTERNAL_GRANT_KIND, this.now())
      .first<{ count: number }>();
    return { configured: true, mcpUrl: `${this.audience}/mcp`, connectionCount: row?.count ?? 0 };
  }

  async issue(owner: string, challenge?: string) {
    if (challenge !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      throw new RelayError(400, "Invalid connection request");
    if (!(await new D1Store(this.db).rateLimit(owner, "external-code", "owner", this.now(), 5, 60_000)))
      throw new RelayError(429, "Too many connection requests");
    if ((await this.state(owner)).connectionCount >= 10)
      throw new RelayError(409, "Disconnect external connections before adding more");
    const code = `link_${randomSecret()}`;
    const expiresAt = this.now() + CODE_MS;
    // One outstanding code per owner. Plaintext is returned once and never persisted.
    await this.db.batch([
      this.db
        .prepare("DELETE FROM relay_records WHERE owner = ? AND kind = 'external-mcp-token' AND expires_at <= ?")
        .bind(owner, this.now()),
      this.db.prepare("DELETE FROM relay_records WHERE owner = ? AND kind = 'external-mcp-code'").bind(owner),
      this.db
        .prepare("INSERT INTO relay_records (owner,kind,id,value,expires_at) VALUES (?,'external-mcp-code',?,?,?)")
        .bind(owner, await hash(code), JSON.stringify({ audience: this.audience, challenge }), expiresAt),
    ]);
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  async exchange(code: string, verifier?: string) {
    if (!/^link_[a-f0-9]{64}$/.test(code)) throw new RelayError(401, "Connection code is invalid or expired");
    if (verifier !== undefined && !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))
      throw new RelayError(401, "Connection code is invalid or expired");
    const challenge =
      verifier === undefined
        ? null
        : btoa(
            String.fromCharCode(
              ...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
            ),
          )
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replaceAll("=", "");
    const token = `mcp_${randomSecret()}`;
    const tokenHash = await hash(token);
    const codeHash = await hash(code);
    const expiresAt = this.now() + GRANT_MS;
    // D1 batch is atomic: only the first exchange inserts a grant and consumes this code.
    const results = await this.db.batch([
      this.db
        .prepare(
          "INSERT INTO relay_records (owner,kind,id,value,expires_at) SELECT owner,?,?,?,? FROM relay_records AS code WHERE kind = 'external-mcp-code' AND id = ? AND expires_at > ? AND json_extract(value,'$.audience') = ? AND json_extract(value,'$.challenge') IS ? AND (SELECT COUNT(*) FROM relay_records AS token WHERE token.owner = code.owner AND token.kind = 'external-mcp-token' AND token.expires_at > ?) < 10",
        )
        .bind(
          EXTERNAL_GRANT_KIND,
          tokenHash,
          JSON.stringify({ audience: this.audience }),
          expiresAt,
          codeHash,
          this.now(),
          this.audience,
          challenge,
          this.now(),
        ),
      this.db
        .prepare(
          "DELETE FROM relay_records WHERE kind = 'external-mcp-code' AND id = ? AND json_extract(value,'$.audience') = ? AND json_extract(value,'$.challenge') IS ?",
        )
        .bind(codeHash, this.audience, challenge),
    ]);
    if (results[0].meta.changes !== 1) throw new RelayError(401, "Connection code is invalid or expired");
    const grant = await this.db
      .prepare("SELECT owner FROM relay_records WHERE kind = ? AND id = ?")
      .bind(EXTERNAL_GRANT_KIND, tokenHash)
      .first<{ owner: string }>();
    if (!grant) throw new RelayError(401, "External connection was disconnected");
    // The public OAuth service gets a stable opaque subject, never the Site's raw account identifier.
    const subject = `site_${await hash(`dots-lens-public-mcp\n${grant.owner}`)}`;
    return { token, subject, expiresAt: new Date(expiresAt).toISOString() };
  }

  async authenticate(request: Request) {
    const match = /^Bearer (mcp_[a-f0-9]{64})$/.exec(request.headers.get("authorization") ?? "");
    if (!match) throw new RelayError(401, "External connection token is required");
    const tokenHash = await hash(match[1]);
    const row = await this.db
      .prepare(
        "SELECT owner FROM relay_records WHERE kind = ? AND id = ? AND expires_at > ? AND json_extract(value,'$.audience') = ?",
      )
      .bind(EXTERNAL_GRANT_KIND, tokenHash, this.now(), this.audience)
      .first<{ owner: string }>();
    if (!row) throw new RelayError(401, "External connection has expired or was disconnected");
    if (!(await new D1Store(this.db).rateLimit(row.owner, "external-mcp", tokenHash, this.now(), 120, 60_000)))
      throw new RelayError(429, "Too many MCP requests");
    if (!(await new D1Store(this.db).rateLimit(row.owner, "external-mcp-owner", "all", this.now(), 240, 60_000)))
      throw new RelayError(429, "Too many MCP requests");
    return { owner: row.owner, grant: tokenHash };
  }

  async revoke(owner: string) {
    await this.db.batch([
      this.db
        .prepare("DELETE FROM relay_records WHERE owner = ? AND kind IN ('external-mcp-code','external-mcp-token')")
        .bind(owner),
      this.db
        .prepare(
          "DELETE FROM relay_records WHERE owner = ? AND kind = 'subscription' AND json_extract(value,'$.externalGrant') IS NOT NULL",
        )
        .bind(owner),
    ]);
    return { disconnected: true };
  }
}

export function externalConnections() {
  const origin = externalOrigin();
  const db = (env as unknown as { DB?: D1Database }).DB;
  if (!origin || !db) throw new RelayError(503, "External MCP is not configured");
  return new ExternalConnections(db, origin);
}
