// Shared helpers for the tests. Not a test file itself (the name has no ".test").
import { pool } from "../src/db.js";

// Safety net: these tests DELETE data. Refuse to run against anything that
// does not look like a test database.
export function assertTestEnvironment(): void {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("test")) {
    throw new Error(`Refusing to run tests: DATABASE_URL must contain "test" (got ${url})`);
  }
}

// Every test starts from empty tables. CASCADE empties tables that point at these.
export async function resetData(): Promise<void> {
  assertTestEnvironment();
  await pool.query("TRUNCATE order_items, orders, products, users RESTART IDENTITY CASCADE");
}

export async function closeConnections(): Promise<void> {
  await pool.end();
}

// Small factories so each test creates only what it needs.
export async function createUser(email = "a@example.com"): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, name) VALUES ($1, 'hash', 'Test') RETURNING id",
    [email],
  );
  return Number(rows[0]!.id);
}

export async function createProduct(sku = "SKU-1", priceCents = 1000, stock = 10): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO products (sku, name, price_cents, stock) VALUES ($1, 'Thing', $2, $3) RETURNING id",
    [sku, priceCents, stock],
  );
  return Number(rows[0]!.id);
}

export async function createOrder(userId: number): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    "INSERT INTO orders (user_id) VALUES ($1) RETURNING id",
    [userId],
  );
  return Number(rows[0]!.id);
}

// Postgres reports WHICH rule failed through a 5-digit code on the error.
// 23505 unique_violation, 23503 foreign_key_violation, 23514 check_violation.
export async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code;
  }
}