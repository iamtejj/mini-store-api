import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db.js";
import { PASSWORD, send, signUp } from "./client.js";
import { closeConnections, createOrderWithItems, resetData } from "./helpers.js";
import { startTestServer } from "./server.js";

let baseUrl: string;
let stop: () => Promise<void>;
let admin: { id: number; token: string };
let customer: { id: number; token: string };

before(async () => {
  ({ baseUrl, close: stop } = await startTestServer());
});
beforeEach(async () => {
  await resetData();
  admin = await signUp(baseUrl, "admin@example.com", "admin");
  customer = await signUp(baseUrl, "customer@example.com");
});
after(async () => {
  await stop();
  await closeConnections();
});

const api = (method: string, path: string, body?: unknown, token?: string) => send(baseUrl, method, path, body, token);

const pen = { sku: "pen-1", name: "Blue pen", priceCents: 150, stock: 100 };

// Creates a product as admin and returns the response body.
async function create(overrides: Record<string, unknown> = {}) {
  const res = await api("POST", "/products", { ...pen, ...overrides }, admin.token);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

describe("POST /products (admin only)", () => {
  it("creates a product: 201, a Location header, and a normalised sku", async () => {
    const res = await api("POST", "/products", pen, admin.token);
    assert.equal(res.status, 201);
    assert.equal(res.headers.get("location"), `/v1/products/${res.body.id}`);
    assert.equal(res.body.sku, "PEN-1"); // upper-cased
    assert.equal(res.body.isActive, true);
    assert.equal(res.body.description, "");
  });

  it("401 without a token, 403 for a customer", async () => {
    assert.equal((await api("POST", "/products", pen)).status, 401);
    assert.equal((await api("POST", "/products", pen, customer.token)).status, 403);
  });

  it("409 SKU_TAKEN for a duplicate sku, whatever the letter case", async () => {
    await create();
    const res = await api("POST", "/products", { ...pen, sku: "PEN-1" }, admin.token);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "SKU_TAKEN");
  });

  it("400 for invalid input: decimal price, negative stock, missing name", async () => {
    assert.equal((await api("POST", "/products", { ...pen, priceCents: 9.99 }, admin.token)).status, 400);
    assert.equal((await api("POST", "/products", { ...pen, stock: -1 }, admin.token)).status, 400);
    assert.equal((await api("POST", "/products", { sku: "X", priceCents: 1 }, admin.token)).status, 400);
  });
});

describe("GET /products/:id", () => {
  it("is public", async () => {
    const created = await create();
    const res = await api("GET", `/products/${created.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.name, "Blue pen");
  });

  it("400 for a bad id, 404 for a missing one", async () => {
    assert.equal((await api("GET", "/products/abc")).status, 400);
    assert.equal((await api("GET", "/products/999999")).status, 404);
  });

  it("a hidden product is a 404 for visitors and customers, but visible to an admin", async () => {
    const created = await create();
    await api("DELETE", `/products/${created.id}`, undefined, admin.token);
    assert.equal((await api("GET", `/products/${created.id}`)).status, 404);
    assert.equal((await api("GET", `/products/${created.id}`, undefined, customer.token)).status, 404);
    const asAdmin = await api("GET", `/products/${created.id}`, undefined, admin.token);
    assert.equal(asAdmin.status, 200);
    assert.equal(asAdmin.body.isActive, false);
  });

  it("a broken token on a public route is a 401, not silently ignored", async () => {
    const created = await create();
    assert.equal((await api("GET", `/products/${created.id}`, undefined, "garbage")).status, 401);
  });
});

describe("GET /products (list, filter, sort, paginate)", () => {
  async function seedCatalog() {
    await create({ sku: "A", name: "Apple pen", priceCents: 300, stock: 5 });
    await create({ sku: "B", name: "Blue notebook", priceCents: 1200, stock: 0 });
    await create({ sku: "C", name: "Cheap pen 50% off", priceCents: 100, stock: 9 });
    await create({ sku: "D", name: "Desk lamp", priceCents: 5000, stock: 2 });
  }
  const names = (body: { data: { name: string }[] }) => body.data.map((p) => p.name);

  it("returns { data, meta } with the newest first by default", async () => {
    await seedCatalog();
    const { status, body } = await api("GET", "/products");
    assert.equal(status, 200);
    assert.deepEqual(names(body), ["Desk lamp", "Cheap pen 50% off", "Blue notebook", "Apple pen"]);
    assert.deepEqual(body.meta, { total: 4, limit: 20, offset: 0 });
  });

  it("q: case-insensitive search in the name", async () => {
    await seedCatalog();
    const { body } = await api("GET", "/products?q=PEN&sort=name&order=asc");
    assert.deepEqual(names(body), ["Apple pen", "Cheap pen 50% off"]);
  });

  it("q: % is searched as a normal character, not as a wildcard", async () => {
    await seedCatalog();
    const { body } = await api("GET", "/products?q=%25"); // %25 is how "%" travels in a URL
    assert.deepEqual(names(body), ["Cheap pen 50% off"]);
  });

  it("minPrice, maxPrice and inStock", async () => {
    await seedCatalog();
    assert.deepEqual(names((await api("GET", "/products?minPrice=300&maxPrice=1200&sort=price&order=asc")).body), [
      "Apple pen",
      "Blue notebook",
    ]);
    assert.deepEqual(names((await api("GET", "/products?inStock=true&sort=name&order=asc")).body), [
      "Apple pen",
      "Cheap pen 50% off",
      "Desk lamp",
    ]);
    assert.deepEqual(names((await api("GET", "/products?inStock=false")).body), ["Blue notebook"]);
  });

  it("sort by price in both directions", async () => {
    await seedCatalog();
    assert.equal(names((await api("GET", "/products?sort=price&order=asc")).body)[0], "Cheap pen 50% off");
    assert.equal(names((await api("GET", "/products?sort=price&order=desc")).body)[0], "Desk lamp");
  });

  it("pages with limit and offset; meta.total stays the full count", async () => {
    await seedCatalog();
    const page1 = await api("GET", "/products?sort=name&order=asc&limit=3&offset=0");
    const page2 = await api("GET", "/products?sort=name&order=asc&limit=3&offset=3");
    assert.deepEqual(names(page1.body), ["Apple pen", "Blue notebook", "Cheap pen 50% off"]);
    assert.deepEqual(names(page2.body), ["Desk lamp"]);
    assert.equal(page1.body.meta.total, 4);
    assert.equal(page2.body.meta.total, 4);
  });

  it("400 for values outside the allowed set", async () => {
    assert.equal((await api("GET", "/products?sort=secret")).status, 400);
    assert.equal((await api("GET", "/products?limit=1000")).status, 400);
    assert.equal((await api("GET", "/products?offset=-1")).status, 400);
    assert.equal((await api("GET", "/products?inStock=maybe")).status, 400);
  });

  it("hidden products: only an admin who asks (includeInactive=true) sees them", async () => {
    const created = await create({ sku: "H", name: "Hidden thing" });
    await create({ sku: "V", name: "Visible thing" });
    await api("DELETE", `/products/${created.id}`, undefined, admin.token);

    assert.deepEqual(names((await api("GET", "/products")).body), ["Visible thing"]);
    assert.deepEqual(names((await api("GET", "/products?includeInactive=true", undefined, customer.token)).body), [
      "Visible thing",
    ]);
    const asAdmin = await api("GET", "/products?includeInactive=true&sort=name&order=asc", undefined, admin.token);
    assert.deepEqual(names(asAdmin.body), ["Hidden thing", "Visible thing"]);
  });
});

describe("PATCH /products/:id", () => {
  it("changes only the fields that were sent", async () => {
    const created = await create();
    const res = await api("PATCH", `/products/${created.id}`, { priceCents: 175 }, admin.token);
    assert.equal(res.status, 200);
    assert.equal(res.body.priceCents, 175);
    assert.equal(res.body.name, "Blue pen"); // untouched
    assert.equal(res.body.stock, 100); // untouched
    assert.ok(new Date(res.body.updatedAt) >= new Date(created.updatedAt));
  });

  it("400 for an empty body or a bad value", async () => {
    const created = await create();
    assert.equal((await api("PATCH", `/products/${created.id}`, {}, admin.token)).status, 400);
    assert.equal((await api("PATCH", `/products/${created.id}`, { stock: -5 }, admin.token)).status, 400);
  });

  it("409 when the new sku belongs to another product", async () => {
    await create({ sku: "ONE" });
    const two = await create({ sku: "TWO" });
    const res = await api("PATCH", `/products/${two.id}`, { sku: "one" }, admin.token);
    assert.equal(res.status, 409);
  });

  it("404 for a missing product, 403 for a customer", async () => {
    const created = await create();
    assert.equal((await api("PATCH", "/products/999999", { stock: 1 }, admin.token)).status, 404);
    assert.equal((await api("PATCH", `/products/${created.id}`, { stock: 1 }, customer.token)).status, 403);
  });
});

describe("DELETE /products/:id", () => {
  it("hides the product (204) and repeating it is still 204", async () => {
    const created = await create();
    assert.equal((await api("DELETE", `/products/${created.id}`, undefined, admin.token)).status, 204);
    assert.equal((await api("DELETE", `/products/${created.id}`, undefined, admin.token)).status, 204);
    const { rows } = await pool.query("SELECT is_active FROM products WHERE id = $1", [created.id]);
    assert.equal(rows[0].is_active, false); // the row is still there
  });

  it("404 for a missing id, 401 without a token, 403 for a customer", async () => {
    const created = await create();
    assert.equal((await api("DELETE", "/products/999999", undefined, admin.token)).status, 404);
    assert.equal((await api("DELETE", `/products/${created.id}`)).status, 401);
    assert.equal((await api("DELETE", `/products/${created.id}`, undefined, customer.token)).status, 403);
  });

  it("a product that was sold can be hidden, and old orders still show it", async () => {
    const created = await create();
    const orderId = await createOrderWithItems(customer.id, [{ productId: created.id, quantity: 2 }]);
    assert.equal((await api("DELETE", `/products/${created.id}`, undefined, admin.token)).status, 204);

    const order = await api("GET", `/orders/${orderId}`, undefined, customer.token);
    assert.equal(order.status, 200);
    assert.equal(order.body.items[0].name, "Blue pen");
  });
});

describe("versioning", () => {
  it("the API lives under /v1; the old unversioned path is gone; /health stays at the root", async () => {
    assert.equal((await fetch(`${baseUrl}/products`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/v1/products`)).status, 200);
  });

  it("login still works under /v1 (sanity check for the move)", async () => {
    const res = await api("POST", "/auth/login", { email: "customer@example.com", password: PASSWORD });
    assert.equal(res.status, 200);
  });
});