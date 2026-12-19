import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { fingerprint, parseIdempotencyKey } from "../src/idempotency.js";
import { chargeCard, gatewayCalls, resetGatewayCalls } from "../src/payment-gateway.js";

describe("parseIdempotencyKey", () => {
  it("accepts a UUID and a simple key", () => {
    assert.equal(parseIdempotencyKey("3f2b8c1e-9d4a-4e6b-8a1c-0b7d5e2f9a10"), "3f2b8c1e-9d4a-4e6b-8a1c-0b7d5e2f9a10");
    assert.equal(parseIdempotencyKey("pay-key-0001"), "pay-key-0001");
  });

  it("rejects a missing or empty header with 400 IDEMPOTENCY_KEY_REQUIRED", () => {
    assert.throws(() => parseIdempotencyKey(undefined), { code: "IDEMPOTENCY_KEY_REQUIRED", statusCode: 400 });
    assert.throws(() => parseIdempotencyKey(""), { code: "IDEMPOTENCY_KEY_REQUIRED" });
  });

  it("rejects keys that are too short, too long or have odd characters", () => {
    assert.throws(() => parseIdempotencyKey("short"), { code: "INVALID_IDEMPOTENCY_KEY", statusCode: 400 });
    assert.throws(() => parseIdempotencyKey("x".repeat(129)), { code: "INVALID_IDEMPOTENCY_KEY" });
    assert.throws(() => parseIdempotencyKey("has spaces in it!"), { code: "INVALID_IDEMPOTENCY_KEY" });
  });
});

describe("fingerprint", () => {
  it("is the same for the same request, whatever the order of the body keys", () => {
    const a = fingerprint("POST", "/orders/1/pay", { paymentToken: "tok_ok", note: "x" });
    const b = fingerprint("POST", "/orders/1/pay", { note: "x", paymentToken: "tok_ok" });
    assert.equal(a, b);
  });

  it("changes when the body, the path or the method changes", () => {
    const base = fingerprint("POST", "/orders/1/pay", { paymentToken: "tok_ok" });
    assert.notEqual(base, fingerprint("POST", "/orders/1/pay", { paymentToken: "tok_declined" }));
    assert.notEqual(base, fingerprint("POST", "/orders/2/pay", { paymentToken: "tok_ok" }));
    assert.notEqual(base, fingerprint("PUT", "/orders/1/pay", { paymentToken: "tok_ok" }));
  });

  it("is a 64-character hex string (SHA-256)", () => {
    assert.match(fingerprint("POST", "/x", {}), /^[0-9a-f]{64}$/);
  });
});

describe("fake payment gateway", () => {
  beforeEach(resetGatewayCalls);

  it("tok_ok succeeds and returns a reference", async () => {
    const result = await chargeCard({ amountCents: 500, token: "tok_ok" });
    assert.equal(result.ok, true);
    if (result.ok) assert.match(result.reference, /^fake_/);
  });

  it("tok_declined and unknown tokens are declined, with a reason", async () => {
    assert.deepEqual(await chargeCard({ amountCents: 500, token: "tok_declined" }), { ok: false, reason: "card_declined" });
    assert.deepEqual(await chargeCard({ amountCents: 500, token: "nonsense" }), { ok: false, reason: "invalid_token" });
  });

  it("records every call, so we can count charges", async () => {
    await chargeCard({ amountCents: 100, token: "tok_ok" });
    await chargeCard({ amountCents: 200, token: "tok_declined" });
    assert.deepEqual(gatewayCalls, [
      { amountCents: 100, token: "tok_ok" },
      { amountCents: 200, token: "tok_declined" },
    ]);
  });
});