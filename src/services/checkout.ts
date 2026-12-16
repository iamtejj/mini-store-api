import { withTransaction } from "../db.js";
import { AppError, ConflictError, NotFoundError, UnprocessableError } from "../errors.js";
import type { PlaceOrderInput } from "../order-schemas.js";
import { adjustStock, lockProducts } from "../repositories/inventory.js";
import {
  getOrderDetail,
  insertOrder,
  insertOrderItem,
  listItemsForRestock,
  lockOrder,
  setOrderStatus,
  type OrderDetail,
} from "../repositories/orders.js";
import type { AuthUser } from "../tokens.js";

// orders.total_cents is a 32-bit integer; refuse anything that would not fit.
const MAX_ORDER_CENTS = 2_000_000_000;

export async function placeOrder(user: AuthUser, input: PlaceOrderInput): Promise<OrderDetail> {
  const orderId = await withTransaction(async (tx) => {
    // 1. LOCK the products. From here until COMMIT nobody else can change their stock.
    const locked = await lockProducts(
      input.items.map((i) => i.productId),
      tx,
    );
    const byId = new Map(locked.map((p) => [p.id, p]));

    // 2. Check the business rules against the locked, current data.
    const unavailable = input.items.filter((i) => !byId.get(i.productId)?.isActive);
    if (unavailable.length > 0) {
      throw new UnprocessableError(
        "PRODUCT_UNAVAILABLE",
        "Some products do not exist or are no longer sold",
        unavailable.map((i) => ({ productId: i.productId })),
      );
    }

    const short = input.items.filter((i) => byId.get(i.productId)!.stock < i.quantity);
    if (short.length > 0) {
      throw new AppError(
        409,
        "INSUFFICIENT_STOCK",
        "Not enough stock for some products",
        short.map((i) => ({ productId: i.productId, requested: i.quantity, available: byId.get(i.productId)!.stock })),
      );
    }

    const totalCents = input.items.reduce((sum, i) => sum + i.quantity * byId.get(i.productId)!.priceCents, 0);
    if (totalCents > MAX_ORDER_CENTS) {
      throw new UnprocessableError("ORDER_TOO_LARGE", "The order total is too large");
    }

    // 3. Write everything. If ANY line fails, the whole transaction rolls back.
    const id = await insertOrder(user.id, totalCents, tx);
    for (const item of input.items) {
      const product = byId.get(item.productId)!;
      await insertOrderItem(
        { orderId: id, productId: item.productId, quantity: item.quantity, unitPriceCents: product.priceCents },
        tx,
      );
      await adjustStock(item.productId, -item.quantity, tx);
    }
    return id; // COMMIT happens when this function returns
  });

  // Read the result AFTER the commit, on a normal connection.
  return (await getOrderDetail(orderId))!;
}

// Cancel a pending order and put the items back in stock. All or nothing.
export async function cancelOrder(user: AuthUser, orderId: number): Promise<OrderDetail> {
  await withTransaction(async (tx) => {
    // Lock the order row: two simultaneous cancels cannot both pass the status check below.
    const order = await lockOrder(orderId, tx);
    if (!order || (order.userId !== user.id && user.role !== "admin")) {
      throw new NotFoundError("Order not found");
    }
    if (order.status !== "pending") {
      throw new ConflictError("ORDER_NOT_CANCELLABLE", `A ${order.status} order cannot be cancelled`);
    }

    for (const item of await listItemsForRestock(orderId, tx)) {
      await adjustStock(item.productId, item.quantity, tx);
    }
    await setOrderStatus(orderId, "cancelled", tx);
  });
  return (await getOrderDetail(orderId))!;
}