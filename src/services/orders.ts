import { NotFoundError } from "../errors.js";
import { getOrderDetail, listOrderSummaries, type OrderDetail, type OrderSummary } from "../repositories/orders.js";
import type { AuthUser } from "../tokens.js";

export function listMyOrders(user: AuthUser): Promise<OrderSummary[]> {
  return listOrderSummaries(user.id);
}

// Ownership check: a customer sees only their own orders; an admin sees any.
// Someone else's order gets 404, the same answer as an order that does not exist,
// so nobody can probe which order ids exist.
export async function getOrderFor(user: AuthUser, orderId: number): Promise<OrderDetail> {
  const order = await getOrderDetail(orderId);
  if (!order || (order.userId !== user.id && user.role !== "admin")) {
    throw new NotFoundError("Order not found");
  }
  return order;
}