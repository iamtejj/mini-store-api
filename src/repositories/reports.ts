import { pool, type Db } from "../db.js";

export interface TopProduct {
  productId: number;
  sku: string;
  name: string;
  unitsSold: number;
  revenueCents: number;
}

export interface CustomerRow {
  id: number;
  email: string;
  name: string;
}

// Best sellers by revenue. Cancelled orders do not count.
// WHERE filters ROWS before grouping (cancelled lines are removed first).
export async function topProducts(limit: number, db: Db = pool): Promise<TopProduct[]> {
  const { rows } = await db.query<{
    id: string;
    sku: string;
    name: string;
    units_sold: string;
    revenue_cents: string;
  }>(
    `SELECT p.id, p.sku, p.name,
            SUM(oi.quantity) AS units_sold,
            SUM(oi.quantity::bigint * oi.unit_price_cents) AS revenue_cents
     FROM order_items oi
     JOIN orders o   ON o.id = oi.order_id
     JOIN products p ON p.id = oi.product_id
     WHERE o.status <> 'cancelled'
     GROUP BY p.id
     ORDER BY revenue_cents DESC, p.id
     LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({
    productId: Number(r.id),
    sku: r.sku,
    name: r.name,
    unitsSold: Number(r.units_sold),
    revenueCents: Number(r.revenue_cents),
  }));
}

// "Anti-join": customers with NO orders. LEFT JOIN keeps every customer, and
// the ones with nothing to match get NULL on the orders side.
export async function customersWithoutOrders(db: Db = pool): Promise<CustomerRow[]> {
  const { rows } = await db.query<{ id: string; email: string; name: string }>(
    `SELECT u.id, u.email, u.name
     FROM users u
     LEFT JOIN orders o ON o.user_id = u.id
     WHERE o.id IS NULL AND u.role = 'customer'
     ORDER BY u.id`,
  );
  return rows.map((r) => ({ id: Number(r.id), email: r.email, name: r.name }));
}

// Customers with at least `minOrders` orders.
// HAVING filters GROUPS after counting; WHERE cannot do this because the
// count does not exist yet when WHERE runs.
export async function repeatCustomers(
  minOrders: number,
  db: Db = pool,
): Promise<(CustomerRow & { orderCount: number })[]> {
  const { rows } = await db.query<{ id: string; email: string; name: string; order_count: number }>(
    `SELECT u.id, u.email, u.name, COUNT(o.id)::int AS order_count
     FROM users u
     JOIN orders o ON o.user_id = u.id
     GROUP BY u.id
     HAVING COUNT(o.id) >= $1
     ORDER BY order_count DESC, u.id`,
    [minOrders],
  );
  return rows.map((r) => ({ id: Number(r.id), email: r.email, name: r.name, orderCount: r.order_count }));
}