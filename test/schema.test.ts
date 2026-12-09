import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db.js";
import {
  closeConnections,
  createOrder,
  createProduct,
  createUser,
  pgErrorCode,
  resetData,
} from "./helpers.js";

const UNIQUE = "23505";
const FOREIGN_KEY = "23503";
const CHECK = "23514";

beforeEach(resetData);
after(closeConnections);

describe("users", () => {
  it("defaults role to customer", async () => {
    const id = await createUser();
    const { rows } = await pool.query("SELECT role FROM users WHERE id = $1", [id]);
    assert.equal(rows[0].role, "customer");
  });

  it("rejects a duplicate email, ignoring letter case", async () => {
    await createUser("Alice@Example.com");
    const code = await pgErrorCode(createUser("alice@example.com"));
    assert.equal(code, UNIQUE);
  });

  it("rejects an unknown role", async () => {
    const code = await pgErrorCode(
      pool.query("INSERT INTO users (email, password_hash, name, role) VALUES ('b@x.com','h','B','boss')"),
    );
    assert.equal(code, CHECK);
  });
});

describe("products", () => {
  it("rejects a duplicate sku", async () => {
    await createProduct("SKU-1");
    assert.equal(await pgErrorCode(createProduct("SKU-1")), UNIQUE);
  });

  it("rejects a negative price", async () => {
    assert.equal(await pgErrorCode(createProduct("SKU-2", -1)), CHECK);
  });

  it("rejects negative stock", async () => {
    assert.equal(await pgErrorCode(createProduct("SKU-3", 100, -5)), CHECK);
  });
});

describe("orders and order_items", () => {
  it("rejects an order for a user that does not exist", async () => {
    assert.equal(await pgErrorCode(createOrder(999)), FOREIGN_KEY);
  });

  it("defaults a new order to pending", async () => {
    const orderId = await createOrder(await createUser());
    const { rows } = await pool.query("SELECT status FROM orders WHERE id = $1", [orderId]);
    assert.equal(rows[0].status, "pending");
  });

  it("rejects an unknown status", async () => {
    const userId = await createUser();
    const code = await pgErrorCode(
      pool.query("INSERT INTO orders (user_id, status) VALUES ($1, 'lost')", [userId]),
    );
    assert.equal(code, CHECK);
  });

  it("rejects quantity 0", async () => {
    const orderId = await createOrder(await createUser());
    const productId = await createProduct();
    const code = await pgErrorCode(
      pool.query(
        "INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) VALUES ($1,$2,0,100)",
        [orderId, productId],
      ),
    );
    assert.equal(code, CHECK);
  });

  it("rejects the same product twice in one order", async () => {
    const orderId = await createOrder(await createUser());
    const productId = await createProduct();
    const add = () =>
      pool.query(
        "INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) VALUES ($1,$2,1,100)",
        [orderId, productId],
      );
    await add();
    assert.equal(await pgErrorCode(add()), UNIQUE);
  });

  it("deleting an order deletes its items (CASCADE)", async () => {
    const orderId = await createOrder(await createUser());
    const productId = await createProduct();
    await pool.query(
      "INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) VALUES ($1,$2,2,500)",
      [orderId, productId],
    );
    await pool.query("DELETE FROM orders WHERE id = $1", [orderId]);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM order_items");
    assert.equal(rows[0].n, 0);
  });

  it("cannot delete a user who has orders (RESTRICT)", async () => {
    const userId = await createUser();
    await createOrder(userId);
    assert.equal(await pgErrorCode(pool.query("DELETE FROM users WHERE id = $1", [userId])), FOREIGN_KEY);
  });

  it("cannot delete a product that was sold (RESTRICT)", async () => {
    const orderId = await createOrder(await createUser());
    const productId = await createProduct();
    await pool.query(
      "INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) VALUES ($1,$2,1,100)",
      [orderId, productId],
    );
    assert.equal(await pgErrorCode(pool.query("DELETE FROM products WHERE id = $1", [productId])), FOREIGN_KEY);
  });

  it("keeps the old price on an order after the product price changes", async () => {
    const orderId = await createOrder(await createUser());
    const productId = await createProduct("SKU-9", 1000);
    await pool.query(
      `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents)
       SELECT $1, id, 1, price_cents FROM products WHERE id = $2`,
      [orderId, productId],
    );
    await pool.query("UPDATE products SET price_cents = 2500 WHERE id = $1", [productId]);
    const { rows } = await pool.query("SELECT unit_price_cents FROM order_items WHERE order_id = $1", [orderId]);
    assert.equal(rows[0].unit_price_cents, 1000);
  });
});