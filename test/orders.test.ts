import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool, type Db } from "../src/db.js";
import {
  getOrderDetail,
  listOrderSummaries,
  listOrdersWithItems,
  listOrdersWithItemsSlow,
} from "../src/repositories/orders.js";
import {
  closeConnections,
  createOrder,
  createOrderWithItems,
  createProduct,
  createUser,
  resetData,
} from "./helpers.js";

beforeEach(resetData);
after(closeConnections);

// Wraps the pool and counts how many queries were sent.
function countingDb(): { db: Db; count: () => number } {
  let n = 0;
  return {
    db: {
      query: (text, values) => {
        n++;
        return pool.query(text, values as unknown[]);
      },
    },
    count: () => n,
  };
}

describe("getOrderDetail", () => {
  it("returns items with product info, line totals and the order total", async () => {
    const userId = await createUser();
    const pen = await createProduct("PEN", 150);
    const book = await createProduct("BOOK", 2000);
    const orderId = await createOrderWithItems(userId, [
      { productId: pen, quantity: 4 },
      { productId: book, quantity: 1 },
    ]);

    const order = await getOrderDetail(orderId);

    assert.ok(order);
    assert.equal(order.userId, userId);
    assert.equal(order.items.length, 2);
    assert.deepEqual(order.items[0], {
      productId: pen,
      sku: "PEN",
      name: "Thing",
      quantity: 4,
      unitPriceCents: 150,
      lineTotalCents: 600,
    });
    assert.equal(order.totalCents, 2600);
  });

  it("returns null when the order does not exist", async () => {
    assert.equal(await getOrderDetail(12345), null);
  });

  it("still returns an order that has no items (LEFT JOIN, not JOIN)", async () => {
    const orderId = await createOrder(await createUser());
    const order = await getOrderDetail(orderId);
    assert.ok(order);
    assert.deepEqual(order.items, []);
    assert.equal(order.totalCents, 0);
  });

  it("shows the price paid, not today's price", async () => {
    const userId = await createUser();
    const productId = await createProduct("PEN", 150);
    const orderId = await createOrderWithItems(userId, [{ productId, quantity: 2 }]);
    await pool.query("UPDATE products SET price_cents = 999 WHERE id = $1", [productId]);

    const order = await getOrderDetail(orderId);
    assert.equal(order!.items[0]!.unitPriceCents, 150);
    assert.equal(order!.totalCents, 300);
  });
});

describe("listing a user's orders", () => {
  async function seedThreeOrders() {
    const alice = await createUser("alice@example.com");
    const bob = await createUser("bob@example.com");
    const pen = await createProduct("PEN", 100);
    const ids = [
      await createOrderWithItems(alice, [{ productId: pen, quantity: 1 }]),
      await createOrderWithItems(alice, [{ productId: pen, quantity: 2 }]),
      await createOrderWithItems(alice, [{ productId: pen, quantity: 3 }]),
    ];
    await createOrderWithItems(bob, [{ productId: pen, quantity: 9 }]); // must not appear
    return { alice, ids };
  }

  it("returns only that user's orders, newest first", async () => {
    const { alice, ids } = await seedThreeOrders();
    const orders = await listOrdersWithItems(alice);
    assert.deepEqual(
      orders.map((o) => o.id),
      [ids[2], ids[1], ids[0]],
    );
  });

  it("N+1: the slow version sends 1 + N queries, the fast one sends 1", async () => {
    const { alice } = await seedThreeOrders(); // 3 orders

    const slow = countingDb();
    const slowResult = await listOrdersWithItemsSlow(alice, slow.db);
    const fast = countingDb();
    const fastResult = await listOrdersWithItems(alice, fast.db);

    assert.deepEqual(slowResult, fastResult); // same answer...
    assert.equal(slow.count(), 4); // ...1 for the list + 3 (one per order)
    assert.equal(fast.count(), 1); // ...in a single round trip
  });

  it("summaries: item count and total computed by the database", async () => {
    const userId = await createUser();
    const pen = await createProduct("PEN", 150);
    const book = await createProduct("BOOK", 2000);
    const empty = await createOrder(userId);
    const full = await createOrderWithItems(userId, [
      { productId: pen, quantity: 4 },
      { productId: book, quantity: 1 },
    ]);

    const summaries = await listOrderSummaries(userId);

    assert.deepEqual(
      summaries.map((s) => [s.id, s.itemCount, s.totalCents]),
      [
        [full, 2, 2600],
        [empty, 0, 0], // the order with no items is still listed, with zeros
      ],
    );
  });
});