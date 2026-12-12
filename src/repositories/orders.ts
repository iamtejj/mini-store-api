import { pool, type Db } from "../db.js";

export interface OrderItemDetail {
  productId: number;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface OrderDetail {
  id: number;
  userId: number;
  status: string;
  createdAt: Date;
  items: OrderItemDetail[];
  totalCents: number;
}

export interface OrderSummary {
  id: number;
  status: string;
  createdAt: Date;
  itemCount: number;
  totalCents: number;
}

// ---------------------------------------------------------------------------
// One query that returns a flat row per (order, item). LEFT JOIN, not JOIN:
// an order with NO items must still come back (with NULLs on the item side).
// ---------------------------------------------------------------------------
const ORDER_ROWS_SQL = `
  SELECT o.id, o.user_id, o.status, o.created_at,
         oi.product_id, p.sku, p.name, oi.quantity, oi.unit_price_cents
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  LEFT JOIN products p     ON p.id = oi.product_id
`;

interface OrderRow {
  id: string;
  user_id: string;
  status: string;
  created_at: Date;
  product_id: string | null; // null when the order has no items
  sku: string | null;
  name: string | null;
  quantity: number | null;
  unit_price_cents: number | null;
}

// Turn flat rows into nested orders. Map keeps insertion order, so the
// ORDER BY of the query decides the order of the result.
function foldRows(rows: OrderRow[]): OrderDetail[] {
  const orders = new Map<number, OrderDetail>();
  for (const row of rows) {
    const id = Number(row.id);
    let order = orders.get(id);
    if (!order) {
      order = {
        id,
        userId: Number(row.user_id),
        status: row.status,
        createdAt: row.created_at,
        items: [],
        totalCents: 0,
      };
      orders.set(id, order);
    }
    if (row.product_id !== null) {
      const quantity = row.quantity!;
      const unitPriceCents = row.unit_price_cents!;
      const lineTotalCents = quantity * unitPriceCents;
      order.items.push({
        productId: Number(row.product_id),
        sku: row.sku!,
        name: row.name!,
        quantity,
        unitPriceCents,
        lineTotalCents,
      });
      order.totalCents += lineTotalCents;
    }
  }
  return [...orders.values()];
}

// 1 query, however many items the order has.
export async function getOrderDetail(orderId: number, db: Db = pool): Promise<OrderDetail | null> {
  const { rows } = await db.query<OrderRow>(`${ORDER_ROWS_SQL} WHERE o.id = $1 ORDER BY oi.id`, [orderId]);
  return foldRows(rows)[0] ?? null;
}

// FAST: 1 query for all orders of a user, with their items.
export async function listOrdersWithItems(userId: number, db: Db = pool): Promise<OrderDetail[]> {
  const { rows } = await db.query<OrderRow>(
    `${ORDER_ROWS_SQL} WHERE o.user_id = $1 
    ORDER BY o.created_at DESC, o.id DESC, oi.id`,
    [userId],
  );
  return foldRows(rows);
}

// SLOW on purpose: the classic N+1. 1 query for the orders, then 1 MORE query
// per order for its items. 50 orders = 51 round trips to the database.
export async function listOrdersWithItemsSlow(userId: number, db: Db = pool): Promise<OrderDetail[]> {
  const { rows: orderRows } = await db.query<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC",
    [userId],
  );
  const result: OrderDetail[] = [];
  for (const { id } of orderRows) {
    const detail = await getOrderDetail(Number(id), db); // <-- one query inside a loop
    if (detail) result.push(detail);
  }
  return result;
}

// Summary list ("My orders" page): counts and totals computed by the database.
// GROUP BY o.id is enough because id is the primary key: every other column of
// orders is determined by it.
export async function listOrderSummaries(userId: number, db: Db = pool): Promise<OrderSummary[]> {
  const { rows } = await db.query<{
    id: string;
    status: string;
    created_at: Date;
    item_count: number;
    total_cents: string;
  }>(
    `SELECT o.id, o.status, o.created_at,
            COUNT(oi.id)::int AS item_count,
            COALESCE(SUM(oi.quantity::bigint * oi.unit_price_cents), 0) AS total_cents
     FROM orders o
     LEFT JOIN order_items oi ON oi.order_id = o.id
     WHERE o.user_id = $1
     GROUP BY o.id
     ORDER BY o.created_at DESC, o.id DESC`,
    [userId],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    status: r.status,
    createdAt: r.created_at,
    itemCount: r.item_count,
    totalCents: Number(r.total_cents), // SUM of bigint comes back as a string
  }));
}