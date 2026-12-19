import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db.js";
import { gatewayCalls, resetGatewayCalls } from "../src/payment-gateway.js";
import { send, signUp } from "./client.js";
import { closeConnections, createOrder, createProduct, createUser, pgErrorCode, resetData } from "./helpers.js";
import { startTestServer } from "./server.js";

let baseUrl: string;
let stop: () => Promise<void>;
let alice: { id: number; token: string };
let bob: { id: number; token: string };
let pen: number;

before(async () => {
  ({ baseUrl, close: stop } = await startTestServer());
});
beforeEach(async () => {
  await resetData();
  resetGatewayCalls();
  alice = await signUp(baseUrl, "alice@example.com");
  bob = await signUp(baseUrl, "bob@example.com");
  pen = await createProduct("PEN", 150, 10);
});
after(async () => {
  await stop();
  await closeConnections();
});

const api = (method: string, path: string, body?: unknown, token?: string, headers?: Record<string, string>) =>
  send(baseUrl, method, path, body, token, headers);

// Places an order for `quantity` pens (150 cents each) and returns it.
async function placeOrder(token: string, quantity = 2) {
  const res = await api("POST", "/orders", { items: [{ productId: pen, quantity }] }, token);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body as { id: number; totalCents: number };
}

const pay = (token: string, orderId: number, key?: string, paymentToken = "tok_ok") =>
  api("POST", `/orders/${orderId}/pay`, { paymentToken }, token, key ? { "idempotency-key": key } : undefined);

const countPayments = async () => Number((await pool.query("SELECT count(*) AS n FROM payments")).rows[0].n);
const orderStatus = async (id: number) =>
  (await pool.query("SELECT status FROM orders WHERE id = $1", [id])).rows[0].status as string;
const stockOf = async (id: number) =>
  Number((await pool.query("SELECT stock FROM products WHERE id = $1", [id])).rows[0].stock);

describe("POST /orders/:id/pay", () => {
  it("pays a pending order: 200, order becomes paid, one payment row with the order total", async () => {
    const order = await placeOrder(alice.token); // 2 x 150 = 300
    const res = await pay(alice.token, order.id, "pay-key-0001");

    assert.equal(res.status, 200);
    assert.equal(res.body.order.status, "paid");
    assert.equal(res.body.payment.amountCents, 300);
    assert.equal(await orderStatus(order.id), "paid");
    assert.equal(await countPayments(), 1);
  });

  it("401 without a token", async () => {
    assert.equal((await pay("", 1, "pay-key-0001")).status, 401);
  });

  it("400 without a key, and 400 for a malformed key; the bank is never called", async () => {
    const order = await placeOrder(alice.token);
    const missing = await pay(alice.token, order.id);
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");

    const bad = await pay(alice.token, order.id, "no!");
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, "INVALID_IDEMPOTENCY_KEY");
    assert.equal(gatewayCalls.length, 0);
  });

  it("same key twice: charged ONCE, and the second answer is the saved first answer", async () => {
    const order = await placeOrder(alice.token);
    const first = await pay(alice.token, order.id, "pay-key-0001");
    const second = await pay(alice.token, order.id, "pay-key-0001");

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(second.body, first.body);
    assert.equal(first.headers.get("idempotent-replayed"), null);
    assert.equal(second.headers.get("idempotent-replayed"), "true");
    assert.equal(gatewayCalls.length, 1);
    assert.equal(await countPayments(), 1);
  });

  it("a NEW key after the order is paid is 409 (the order state protects the data)", async () => {
    const order = await placeOrder(alice.token);
    await pay(alice.token, order.id, "pay-key-0001");

    const again = await pay(alice.token, order.id, "pay-key-0002");
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "ORDER_NOT_PAYABLE");
    assert.equal(gatewayCalls.length, 1);
  });

  it("5 simultaneous requests with the same key: all get 200, one charge, 4 replays", async () => {
    const order = await placeOrder(alice.token);
    const results = await Promise.all(Array.from({ length: 5 }, () => pay(alice.token, order.id, "pay-key-0005")));

    assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.status)));
    assert.equal(results.filter((r) => r.headers.get("idempotent-replayed") === "true").length, 4);
    assert.equal(new Set(results.map((r) => r.body.payment.id)).size, 1); // every answer names the same payment
    assert.equal(gatewayCalls.length, 1);
    assert.equal(await countPayments(), 1);
  });

  it("3 simultaneous requests with DIFFERENT keys: one wins, two get 409, one charge", async () => {
    const order = await placeOrder(alice.token);
    const results = await Promise.all([
      pay(alice.token, order.id, "pay-key-000a"),
      pay(alice.token, order.id, "pay-key-000b"),
      pay(alice.token, order.id, "pay-key-000c"),
    ]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal(gatewayCalls.length, 1);
    assert.equal(await countPayments(), 1);
  });

  it("the same key for a DIFFERENT request is 422 IDEMPOTENCY_KEY_REUSED", async () => {
    const first = await placeOrder(alice.token);
    const second = await placeOrder(alice.token);
    assert.equal((await pay(alice.token, first.id, "pay-key-0001")).status, 200);

    const res = await pay(alice.token, second.id, "pay-key-0001");
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, "IDEMPOTENCY_KEY_REUSED");
    assert.equal(await orderStatus(second.id), "pending");
    assert.equal(gatewayCalls.length, 1);
  });

  it("keys belong to a user: two users can use the same key text", async () => {
    const aliceOrder = await placeOrder(alice.token);
    const bobOrder = await placeOrder(bob.token);

    const a = await pay(alice.token, aliceOrder.id, "shared-key-0001");
    const b = await pay(bob.token, bobOrder.id, "shared-key-0001");

    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(b.headers.get("idempotent-replayed"), null); // Bob did not get Alice's answer
    assert.equal(gatewayCalls.length, 2);
    assert.equal(await countPayments(), 2);
  });

  it("a declined card is 402, leaves the order pending, and is NOT remembered: the same key can retry", async () => {
    const order = await placeOrder(alice.token);

    const declined = await pay(alice.token, order.id, "pay-key-0001", "tok_declined");
    assert.equal(declined.status, 402);
    assert.equal(declined.body.error.code, "PAYMENT_DECLINED");
    assert.deepEqual(declined.body.error.details, { reason: "card_declined" });
    assert.equal(await orderStatus(order.id), "pending");
    assert.equal(await countPayments(), 0);

    const invalid = await pay(alice.token, order.id, "pay-key-0002", "nonsense");
    assert.equal(invalid.status, 402);

    const retry = await pay(alice.token, order.id, "pay-key-0001", "tok_ok");
    assert.equal(retry.status, 200);
    assert.equal(gatewayCalls.length, 3); // two failed attempts and the good one
    assert.equal(await countPayments(), 1);
  });

  it("someone else's order is a 404 and the bank is not called; a cancelled order is a 409", async () => {
    const order = await placeOrder(alice.token);
    assert.equal((await pay(bob.token, order.id, "pay-key-0001")).status, 404);
    assert.equal(gatewayCalls.length, 0);

    await api("POST", `/orders/${order.id}/cancel`, undefined, alice.token);
    const res = await pay(alice.token, order.id, "pay-key-0002");
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "ORDER_NOT_PAYABLE");
  });

  it("a paid order can no longer be cancelled, and the stock stays taken", async () => {
    const order = await placeOrder(alice.token, 2); // stock 10 -> 8
    await pay(alice.token, order.id, "pay-key-0001");

    const cancel = await api("POST", `/orders/${order.id}/cancel`, undefined, alice.token);
    assert.equal(cancel.status, 409);
    assert.equal(cancel.body.error.code, "ORDER_NOT_CANCELLABLE");
    assert.equal(await stockOf(pen), 8);
  });
});

describe("database safety net", () => {
  it("even if the code had a bug, the database refuses a second payment for the same order", async () => {
    const userId = await createUser("carol@example.com");
    const orderId = await createOrder(userId);
    const insert = () =>
      pool.query("INSERT INTO payments (order_id, amount_cents, provider_reference) VALUES ($1, 100, 'x')", [orderId]);

    await insert();
    assert.equal(await pgErrorCode(insert()), "23505");
  });
});