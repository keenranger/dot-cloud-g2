import { hash, randomSecret, RelayError } from "../relay/core";
import { D1Store } from "../relay/store";

const kind = "hey-even-device";
export class HeyEvenCredentials {
  private store: D1Store;
  private db: D1Database;
  constructor(db: D1Database) {
    this.db = db;
    this.store = new D1Store(db);
  }
  async list(owner: string) {
    return (await this.store.list(owner, kind)).map((row) => ({
      id: JSON.parse(row.value).id as string,
      createdAt: JSON.parse(row.value).createdAt as string,
    }));
  }
  async issue(owner: string) {
    if (!(await this.store.rateLimit(owner, "hey-even-issue", "owner", Date.now(), 5, 60_000)))
      throw new RelayError(429, "Try again later");
    if ((await this.list(owner)).length >= 10) throw new RelayError(409, "Revoke a Hey Even connection first");
    const token = `he_${randomSecret()}`;
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await this.store.insert({
      owner,
      kind,
      id: await hash(token),
      value: JSON.stringify({ id, createdAt }),
      expires_at: null,
    });
    return { id, createdAt, token };
  }
  async authenticate(token: string) {
    if (!/^he_[a-f0-9]{64}$/.test(token)) throw new RelayError(401, "Hey Even credential is required");
    const row = await this.db
      .prepare("SELECT * FROM relay_records WHERE kind = ? AND id = ?")
      .bind(kind, await hash(token))
      .first<{ owner: string; value: string }>();
    if (!row) throw new RelayError(401, "Hey Even credential was revoked or is invalid");
    return { owner: row.owner, id: JSON.parse(row.value).id as string };
  }
  async revoke(owner: string, id: string) {
    await this.db
      .prepare("DELETE FROM relay_records WHERE owner = ? AND kind = ? AND json_extract(value, '$.id') = ?")
      .bind(owner, kind, id)
      .run();
  }
  async isActive(owner: string, id: string) {
    return !!(await this.db
      .prepare("SELECT id FROM relay_records WHERE owner = ? AND kind = ? AND json_extract(value, '$.id') = ? LIMIT 1")
      .bind(owner, kind, id)
      .first());
  }
}
