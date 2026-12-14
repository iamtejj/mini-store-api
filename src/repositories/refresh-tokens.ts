import { pool, type Db } from "../db.js";

export interface RefreshTokenRow {
  id: number;
  userId: number;
  expiresAt: Date;
  revokedAt: Date | null;
}

export async function insertRefreshToken(
  input: { userId: number; tokenHash: string; expiresAt: Date },
  db: Db = pool,
): Promise<void> {
  await db.query("INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)", [
    input.userId,
    input.tokenHash,
    input.expiresAt,
  ]);
}

export async function findRefreshTokenByHash(tokenHash: string, db: Db = pool): Promise<RefreshTokenRow | null> {
  const { rows } = await db.query<{ id: string; user_id: string; expires_at: Date; revoked_at: Date | null }>(
    "SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1",
    [tokenHash],
  );
  const r = rows[0];
  return r ? { id: Number(r.id), userId: Number(r.user_id), expiresAt: r.expires_at, revokedAt: r.revoked_at } : null;
}

// Atomic "use it exactly once". The WHERE revoked_at IS NULL means that if two
// requests present the same token at the same moment, only ONE update changes
// a row. The other gets false and is treated as reuse.
export async function revokeIfActive(id: number, db: Db = pool): Promise<boolean> {
  const { rowCount } = await db.query(
    "UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL",
    [id],
  );
  return rowCount === 1;
}

export async function revokeAllForUser(userId: number, db: Db = pool): Promise<void> {
  await db.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
}