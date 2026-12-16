import { pool, type Db } from "../db.js";

export interface LockedProduct {
  id: number;
  priceCents: number;
  stock: number;
  isActive: boolean;
}

// FOR UPDATE: the selected rows are LOCKED until this transaction ends. Anyone else who
// wants to lock or change them waits here, then reads the new values.
// ORDER BY id: every transaction locks products in the SAME order, so two orders that
// contain the same products can never wait for each other in a circle (deadlock).
// Must run inside withTransaction (a lock lasts until COMMIT or ROLLBACK).
export async function lockProducts(ids: number[], tx: Db): Promise<LockedProduct[]> {
  const { rows } = await tx.query<{ id: string; price_cents: number; stock: number; is_active: boolean }>(
    `SELECT id, price_cents, stock, is_active
     FROM products
     WHERE id = ANY($1::bigint[])
     ORDER BY id
     FOR UPDATE`,
    [ids],
  );
  return rows.map((r) => ({ id: Number(r.id), priceCents: r.price_cents, stock: r.stock, isActive: r.is_active }));
}

// Relative update ("stock - n"), not "set stock to a number I read earlier".
// The CHECK (stock >= 0) from Day 1 is the last safety net if a bug ever skips the checks.
export async function adjustStock(productId: number, delta: number, db: Db = pool): Promise<void> {
  await db.query("UPDATE products SET stock = stock + $2, updated_at = now() WHERE id = $1", [productId, delta]);
}