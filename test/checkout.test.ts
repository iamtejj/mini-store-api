import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db.js";
import { send, signUp } from "./client.js";
import { closeConnections, createProduct, resetData } from "./helpers.js";
import { startTestServer } from "./server.js";

let baseUrl: string;
let stop: () => Promise<void>;
let alice: { id: number; token: string };
let bob: { id: number; token: string };

before(async () => {
  ({ baseUrl, close: stop } = await startTestServer());
});
beforeEach(async () => {
  await resetData();
  alice = await signUp(baseUrl, "alice@example.com");
  bob = await signUp(baseUrl, "bob@example.com");
});
after(async () => {
  await stop();
  await closeConnections();
});

const api = (method: string, path: string, body?: unknown, token?: string) => send(baseUrl, method, path, body, token);
const order = (token: string, items: { productId: number; quantity: number }[]) =>
  api("POST", "/orders", { items }, token);
const stockOf = async (productId: number) =>
  Number((await pool.query("SELECT stock FROM products WHERE id = $1", [productId])).rows[0].stock);
const countRows = async (table: "orders" | "order_items") =>
  Number((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

describe("POST /orders", () => {
  it("creates the order, copies the prices, computes the total and takes the stock", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const book = await createProduct("BOOK", 2000, 5);

    const res = await order(alice.token, [
      { productId: pen, quantity: 4 },
      { productId: book, quantity: 1 },
    ]);

    assert.equal(res.status, 201);
    assert.equal(res.headers.get("location"), `/v1/orders/${res.body.id}`);
    assert.equal(res.body.status, "pending");
    assert.equal(res.body.userId, alice.id);
    assert.equal(res.body.totalCents, 2600);
    assert.equal(res.body.items.length, 2);
    assert.equal(await stockOf(pen), 6);
    assert.equal(await stockOf(book), 4);

    const { rows } = await pool.query("SELECT total_cents FROM orders WHERE id = $1", [res.body.id]);
    assert.equal(rows[0].total_cents, 2600); // the total is stored on the order too
  });

  it("401 without a token", async () => {
    assert.equal((await api("POST", "/orders", { items: [{ productId: 1, quantity: 1 }] })).status, 401);
  });

  it("400 for an empty order, quantity 0, or the same product twice", async () => {
    const pen = await createProduct("PEN", 150, 10);
    assert.equal((await order(alice.token, [])).status, 400);
    assert.equal((await order(alice.token, [{ productId: pen, quantity: 0 }])).status, 400);
    const twice = await order(alice.token, [
      { productId: pen, quantity: 1 },
      { productId: pen, quantity: 2 },
    ]);
    assert.equal(twice.status, 400);
  });

  it("422 PRODUCT_UNAVAILABLE for an unknown or hidden product, and nothing changes", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const hidden = await createProduct("OLD", 100, 10);
    await pool.query("UPDATE products SET is_active = false WHERE id = $1", [hidden]);

    const unknown = await order(alice.token, [{ productId: 999999, quantity: 1 }]);
    assert.equal(unknown.status, 422);
    assert.equal(unknown.body.error.code, "PRODUCT_UNAVAILABLE");

    const mixed = await order(alice.token, [
      { productId: pen, quantity: 1 },
      { productId: hidden, quantity: 1 },
    ]);
    assert.equal(mixed.status, 422);
    assert.equal(await stockOf(pen), 10);
    assert.equal(await countRows("orders"), 0);
  });

  it("409 INSUFFICIENT_STOCK tells which product and how much is left", async () => {
    const pen = await createProduct("PEN", 150, 3);
    const res = await order(alice.token, [{ productId: pen, quantity: 5 }]);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "INSUFFICIENT_STOCK");
    assert.deepEqual(res.body.error.details, [{ productId: pen, requested: 5, available: 3 }]);
    assert.equal(await stockOf(pen), 3);
  });

  it("all or nothing: if the second line fails, the first line is not kept", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const lamp = await createProduct("LAMP", 5000, 1);

    const res = await order(alice.token, [
      { productId: pen, quantity: 2 },
      { productId: lamp, quantity: 3 }, // not enough lamps
    ]);

    assert.equal(res.status, 409);
    assert.equal(await stockOf(pen), 10); // untouched
    assert.equal(await countRows("orders"), 0);
    assert.equal(await countRows("order_items"), 0);
  });

  it("a later price change does not touch an existing order", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const first = await order(alice.token, [{ productId: pen, quantity: 2 }]);
    await pool.query("UPDATE products SET price_cents = 999 WHERE id = $1", [pen]);
    const second = await order(alice.token, [{ productId: pen, quantity: 2 }]);

    const reread = await api("GET", `/orders/${first.body.id}`, undefined, alice.token);
    assert.equal(reread.body.totalCents, 300);
    assert.equal(second.body.totalCents, 1998);
  });

  it("422 ORDER_TOO_LARGE when the total would not fit in the database column", async () => {
    const gold = await createProduct("GOLD", 100_000_000, 100);
    const res = await order(alice.token, [{ productId: gold, quantity: 21 }]); // 2.1 billion cents
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, "ORDER_TOO_LARGE");
    assert.equal(await stockOf(gold), 100);
  });
});

describe("concurrency: many customers, one product", () => {
  it("the last item cannot be sold twice: 5 simultaneous orders, stock 1 -> exactly 1 wins", async () => {
    const lamp = await createProduct("LAMP", 5000, 1);

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => order(i % 2 === 0 ? alice.token : bob.token, [{ productId: lamp, quantity: 1 }])),
    );

    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 409, 409, 409, 409]);
    assert.equal(await stockOf(lamp), 0);
    assert.equal(await countRows("orders"), 1);
    assert.equal(await countRows("order_items"), 1);
  });

  it("stock 10, 20 simultaneous orders -> exactly 10 succeed, 10 are refused, stock ends at 0", async () => {
    const mug = await createProduct("MUG", 900, 10);

    const results = await Promise.all(
      Array.from({ length: 20 }, () => order(alice.token, [{ productId: mug, quantity: 1 }])),
    );

    assert.equal(results.filter((r) => r.status === 201).length, 10);
    assert.equal(results.filter((r) => r.status === 409).length, 10);
    assert.equal(await stockOf(mug), 0);
    assert.equal(await countRows("orders"), 10);
  });

  it("no deadlock: orders listing the same products in opposite order all succeed", async () => {
    const a = await createProduct("A", 100, 100);
    const b = await createProduct("B", 100, 100);

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        order(alice.token, i % 2 === 0
          ? [{ productId: a, quantity: 1 }, { productId: b, quantity: 1 }]
          : [{ productId: b, quantity: 1 }, { productId: a, quantity: 1 }]),
      ),
    );

    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.status)));
    assert.equal(await stockOf(a), 88);
    assert.equal(await stockOf(b), 88);
  });
});

describe("POST /orders/:id/cancel", () => {
  it("cancels a pending order and puts the stock back", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const placed = await order(alice.token, [{ productId: pen, quantity: 4 }]);
    assert.equal(await stockOf(pen), 6);

    const res = await api("POST", `/orders/${placed.body.id}/cancel`, undefined, alice.token);
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "cancelled");
    assert.equal(await stockOf(pen), 10);
  });

  it("cancelling twice: the second is 409 and the stock is restored only once", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const placed = await order(alice.token, [{ productId: pen, quantity: 4 }]);
    await api("POST", `/orders/${placed.body.id}/cancel`, undefined, alice.token);

    const again = await api("POST", `/orders/${placed.body.id}/cancel`, undefined, alice.token);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "ORDER_NOT_CANCELLABLE");
    assert.equal(await stockOf(pen), 10);
  });

  it("two simultaneous cancels: one wins, the stock is restored once", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const placed = await order(alice.token, [{ productId: pen, quantity: 4 }]);

    const results = await Promise.all([
      api("POST", `/orders/${placed.body.id}/cancel`, undefined, alice.token),
      api("POST", `/orders/${placed.body.id}/cancel`, undefined, alice.token),
      api("POST", `/orders/${placed.body.id}/cancel`, undefined, alice.token),
    ]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal(await stockOf(pen), 10);
  });

  it("someone else's order is a 404; a paid order cannot be cancelled", async () => {
    const pen = await createProduct("PEN", 150, 10);
    const placed = await order(alice.token, [{ productId: pen, quantity: 1 }]);

    assert.equal((await api("POST", `/orders/${placed.body.id}/cancel`, undefined, bob.token)).status, 404);

    await pool.query("UPDATE orders SET status = 'paid' WHERE id = $1", [placed.body.id]);
    assert.equal((await api("POST", `/orders/${placed.body.id}/cancel`, undefined, alice.token)).status, 409);
    assert.equal(await stockOf(pen), 9);
  });
});