import { withTransaction, type Db } from "../db.js";
import { ConflictError, UnprocessableError } from "../errors.js";
import { claimKey, saveResponse } from "../repositories/idempotency.js";
import type { AuthUser } from "../tokens.js";

export interface StoredResponse {
  status: number;
  body: unknown;
}

// Runs `operation` at most once per (user, key).
//   first call  -> claim the key, run the operation, save its answer, commit (all one transaction)
//   later calls -> return the saved answer; the operation is NOT run again
// If the operation throws, everything rolls back, including the key, so the client can retry.
export async function runIdempotent(
  user: AuthUser,
  key: string,
  requestHash: string,
  operation: (tx: Db) => Promise<StoredResponse>,
): Promise<StoredResponse & { replayed: boolean }> {
  return withTransaction(async (tx) => {
    const claim = await claimKey(user.id, key, requestHash, tx);

    if (claim.kind === "existing") {
      if (claim.requestHash !== requestHash) {
        throw new UnprocessableError(
          "IDEMPOTENCY_KEY_REUSED",
          "This Idempotency-Key was already used with a different request",
        );
      }
      // A committed row always has its answer. This guard only protects against a future bug.
      if (claim.status === null) {
        throw new ConflictError("REQUEST_IN_PROGRESS", "A request with this key is still being processed");
      }
      return { status: claim.status, body: claim.body, replayed: true };
    }

    const response = await operation(tx);
    await saveResponse(user.id, key, response.status, response.body, tx);
    return { ...response, replayed: false };
  });
}