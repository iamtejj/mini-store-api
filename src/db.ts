import pg from "pg";

const { DATABASE_URL } = process.env;

// Fail fast: without this, pg silently falls back to default settings
// and may connect to the wrong database.
if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
}

export const pool = new pg.Pool({ connectionString: DATABASE_URL });

// An idle client can fail (database restarted). Without a listener Node crashes.
pool.on("error", (err) => console.error("unexpected error on an idle database client", err));

export interface Db {
  query<R extends pg.QueryResultRow = any>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

// Runs `fn` as ONE transaction on ONE dedicated connection:
//   BEGIN -> fn(tx) -> COMMIT, or ROLLBACK if fn throws.
// Inside fn, use ONLY `tx` for queries. pool.query() would run on a different
// connection, outside the transaction, and would not see or undo its changes.
export async function withTransaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect(); // one connection for the whole transaction
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK"); // undo everything fn did
    } catch {
      // the connection itself is broken; the original error is the one that matters
    }
    throw err;
  } finally {
    client.release(); // always give the connection back
  }
}