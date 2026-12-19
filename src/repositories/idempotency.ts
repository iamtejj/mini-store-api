import type { Db } from "../db.js";

export type KeyClaim =
  | { kind: "claimed" } // we are the first: go and do the work
  | { kind: "existing"; requestHash: string; status: number | null; body: unknown };

// Try to insert the key. If another transaction has inserted the same (user, key) but has
// not committed yet, THIS INSERT WAITS until that transaction commits or rolls back.
//   committed   -> conflict -> DO NOTHING -> we read the saved answer
//   rolled back -> our insert succeeds    -> we do the work ourselves
export async function claimKey(userId: number, key: string, requestHash: string, tx: Db): Promise<KeyClaim> {
  const inserted = await tx.query(
    `INSERT INTO idempotency_keys (user_id, idempotency_key, request_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [userId, key, requestHash],
  );
  if (inserted.rowCount === 1) return { kind: "claimed" };

  const { rows } = await tx.query<{ request_hash: string; response_status: number | null; response_body: unknown }>(
    `SELECT request_hash, response_status, response_body
     FROM idempotency_keys
     WHERE user_id = $1 AND idempotency_key = $2`,
    [userId, key],
  );
  const row = rows[0]!;
  return { kind: "existing", requestHash: row.request_hash, status: row.response_status, body: row.response_body };
}

export async function saveResponse(
  userId: number,
  key: string,
  status: number,
  body: unknown,
  tx: Db,
): Promise<void> {
  await tx.query(
    `UPDATE idempotency_keys
     SET response_status = $3, response_body = $4::jsonb
     WHERE user_id = $1 AND idempotency_key = $2`,
    [userId, key, status, JSON.stringify(body)],
  );
}