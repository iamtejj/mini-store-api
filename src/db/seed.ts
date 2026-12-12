import { pool } from "../db.js";

// DEV ONLY: wipes the store tables and inserts the same sample data every time.
async function seed(): Promise<void> {
  await pool.query("TRUNCATE order_items, orders, products, users RESTART IDENTITY CASCADE");

  await pool.query(`
    INSERT INTO users (email, password_hash, name, role) VALUES
      ('alice@example.com', 'x', 'Alice', 'customer'),
      ('bob@example.com',   'x', 'Bob',   'customer'),
      ('cara@example.com',  'x', 'Cara',  'customer'),
      ('admin@example.com', 'x', 'Admin', 'admin')`);

  await pool.query(`
    INSERT INTO products (sku, name, price_cents, stock) VALUES
      ('PEN',  'Pen',          150, 100),
      ('BOOK', 'Notebook',    2000,  50),
      ('LAMP', 'Desk lamp',   5000,  10),
      ('MUG',  'Coffee mug',   900,  40)`);

  // orders: (user, status). ids start at 1 because of RESTART IDENTITY.
  await pool.query(`
    INSERT INTO orders (user_id, status) VALUES
      (1, 'paid'), (1, 'shipped'), (2, 'paid'), (1, 'cancelled'), (2, 'pending')`);

  // items: (order, product, quantity), price copied from the product (snapshot).
  await pool.query(`
    INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents)
    SELECT v.order_id, p.id, v.quantity, p.price_cents
    FROM (VALUES (1,1,4), (1,2,1), (2,4,2), (3,3,1), (3,1,10), (4,3,2)) AS v(order_id, product_id, quantity)
    JOIN products p ON p.id = v.product_id`);
  // order 5 has NO items on purpose; Cara has no orders on purpose.

  console.log("seeded: 4 users, 4 products, 5 orders (order 5 is empty, Cara never ordered)");
}

seed()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err);
    await pool.end();
    process.exit(1);
  });