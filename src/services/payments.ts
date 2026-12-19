import type { Db } from "../db.js";
import { AppError, ConflictError, NotFoundError } from "../errors.js";
import { chargeCard } from "../payment-gateway.js";
import type { PayOrderInput } from "../payment-schemas.js";
import { getOrderDetail, setOrderStatus } from "../repositories/orders.js";
import { insertPayment, lockOrderForPayment } from "../repositories/payments.js";
import type { AuthUser } from "../tokens.js";
import type { StoredResponse } from "./idempotency.js";

// Runs INSIDE the idempotency transaction (`tx`): if anything throws, nothing is kept.
export async function payOrder(
  user: AuthUser,
  orderId: number,
  input: PayOrderInput,
  tx: Db,
): Promise<StoredResponse> {
  // 1. Lock the order. A second payment attempt for it waits here.
  const order = await lockOrderForPayment(orderId, tx);
  if (!order || order.userId !== user.id) throw new NotFoundError("Order not found"); // same answer for "not yours"
  if (order.status !== "pending") {
    throw new ConflictError("ORDER_NOT_PAYABLE", `A ${order.status} order cannot be paid`);
  }

  // 2. Ask the (fake) bank to charge the card.
  const charge = await chargeCard({ amountCents: order.totalCents, token: input.paymentToken });
  if (!charge.ok) {
    throw new AppError(402, "PAYMENT_DECLINED", "The payment was declined", { reason: charge.reason });
  }

  // 3. Record the payment and mark the order paid.
  const paymentId = await insertPayment(
    { orderId, amountCents: order.totalCents, providerReference: charge.reference },
    tx,
  );
  await setOrderStatus(orderId, "paid", tx);

  return {
    status: 200,
    body: {
      order: await getOrderDetail(orderId, tx),
      payment: { id: paymentId, amountCents: order.totalCents, reference: charge.reference },
    },
  };
}