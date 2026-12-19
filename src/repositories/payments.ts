import type { Db } from "../db.js";

export interface PayableOrder {
  id: number;
  userId: number;
  status: string;
  totalCents: number;
}

// FOR UPDATE: two requests paying the same order cannot run this part at the same time.
export async function lockOrderForPayment(orderId: number, tx: Db): Promise<PayableOrder | null> {
  const { rows } = await tx.query<{ id: string; user_id: string; status: string; total_cents: number }>(
    "SELECT id, user_id, status, total_cents FROM orders WHERE id = $1 FOR UPDATE",
    [orderId],
  );
  const r = rows[0];
  return r ? { id: Number(r.id), userId: Number(r.user_id), status: r.status, totalCents: r.total_cents } : null;
}

export async function insertPayment(
  input: { orderId: number; amountCents: number; providerReference: string },
  tx: Db,
): Promise<number> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO payments (order_id, amount_cents, provider_reference)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [input.orderId, input.amountCents, input.providerReference],
  );
  return Number(rows[0]!.id);
}