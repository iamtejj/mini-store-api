import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { customersWithoutOrders, repeatCustomers, topProducts } from "../src/repositories/reports.js";
import { pool } from "../src/db.js";
import { closeConnections, createOrderWithItems, createProduct, createUser, resetData } from "./helpers.js";

beforeEach(resetData);
after(closeConnections);

describe("topProducts", () => {
  it("ranks by revenue and ignores cancelled orders", async () => {
    const user = await createUser();
    const pen = await createProduct("PEN", 100); // 10 sold = 1000
    const book = await createProduct("BOOK", 2000); // 1 sold = 2000
    const lamp = await createProduct("LAMP", 5000); // only in a cancelled order
    await createOrderWithItems(user, [{ productId: pen, quantity: 6 }]);
    await createOrderWithItems(user, [{ productId: pen, quantity: 4 }, { productId: book, quantity: 1 }]);
    await createOrderWithItems(user, [{ productId: lamp, quantity: 3 }], "cancelled");

    const top = await topProducts(10);

    assert.deepEqual(
      top.map((p) => [p.sku, p.unitsSold, p.revenueCents]),
      [
        ["BOOK", 1, 2000],
        ["PEN", 10, 1000],
      ],
    );
  });

  it("respects the limit", async () => {
    const user = await createUser();
    for (const sku of ["A", "B", "C"]) {
      const id = await createProduct(sku, 100);
      await createOrderWithItems(user, [{ productId: id, quantity: 1 }]);
    }
    assert.equal((await topProducts(2)).length, 2);
  });

  it("uses the price paid at the time, not the current price", async () => {
    const user = await createUser();
    const pen = await createProduct("PEN", 100);
    await createOrderWithItems(user, [{ productId: pen, quantity: 2 }]);
    await pool.query("UPDATE products SET price_cents = 9999 WHERE id = $1", [pen]);
    assert.equal((await topProducts(1))[0]!.revenueCents, 200);
  });
});

describe("customers", () => {
  it("customersWithoutOrders lists only customers who never ordered (no admins)", async () => {
    const buyer = await createUser("buyer@example.com");
    const lurker = await createUser("lurker@example.com");
    await pool.query("INSERT INTO users (email, password_hash, name, role) VALUES ('boss@example.com','h','Boss','admin')");
    const pen = await createProduct("PEN", 100);
    await createOrderWithItems(buyer, [{ productId: pen, quantity: 1 }]);

    const rows = await customersWithoutOrders();
    assert.deepEqual(rows.map((r) => r.id), [lurker]);
  });

  it("repeatCustomers uses HAVING to keep only customers with enough orders", async () => {
    const once = await createUser("once@example.com");
    const twice = await createUser("twice@example.com");
    const pen = await createProduct("PEN", 100);
    await createOrderWithItems(once, [{ productId: pen, quantity: 1 }]);
    await createOrderWithItems(twice, [{ productId: pen, quantity: 1 }]);
    await createOrderWithItems(twice, [{ productId: pen, quantity: 1 }]);

    const rows = await repeatCustomers(2);
    assert.deepEqual(rows.map((r) => [r.id, r.orderCount]), [[twice, 2]]);
  });
});