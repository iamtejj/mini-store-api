// Unit tests: pure modules only (no database, no server), so they run in milliseconds.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../src/passwords.js";
import { loginSchema, registerSchema } from "../src/schemas.js";
import { signAccessToken, verifyAccessToken } from "../src/tokens.js";
import { generateRefreshToken, hashRefreshToken, refreshTokenExpiry } from "../src/refresh-tokens.js";

describe("passwords", () => {
  it("verifies the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery");
    assert.equal(await verifyPassword("correct horse battery", hash), true);
    assert.equal(await verifyPassword("wrong password", hash), false);
  });

  it("never stores the password itself, and salts every hash", async () => {
    const a = await hashPassword("same-password");
    const b = await hashPassword("same-password");
    assert.ok(!a.includes("same-password"));
    assert.notEqual(a, b); // same password, different hash: that is the salt
  });

  it("returns false (not an exception) for a malformed stored hash", async () => {
    assert.equal(await verifyPassword("x", "not-a-hash"), false);
  });
});

describe("access tokens", () => {
  it("round trip: what you sign is what you get back", async () => {
    const token = await signAccessToken({ id: 42, role: "admin" });
    assert.deepEqual(await verifyAccessToken(token), { id: 42, role: "admin" });
  });

  it("rejects a token whose payload was edited", async () => {
    const token = await signAccessToken({ id: 1, role: "customer" });
    const [header, , signature] = token.split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ sub: "1", role: "admin" })).toString("base64url");
    await assert.rejects(verifyAccessToken(`${header}.${forgedPayload}.${signature}`), { code: "INVALID_TOKEN" });
  });

  it("rejects an expired token", async () => {
    const token = await signAccessToken({ id: 1, role: "customer" }, -10); // expired 10 seconds ago
    await assert.rejects(verifyAccessToken(token), { code: "INVALID_TOKEN" });
  });

  it('rejects an unsigned token ("alg: none")', async () => {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${enc({ alg: "none", typ: "JWT" })}.${enc({ sub: "1", role: "admin" })}.`;
    await assert.rejects(verifyAccessToken(unsigned), { code: "INVALID_TOKEN" });
  });

  it("rejects garbage", async () => {
    await assert.rejects(verifyAccessToken("hello"), { code: "INVALID_TOKEN" });
  });
});

describe("schemas", () => {
  it("register: trims and lowercases the email", () => {
    const parsed = registerSchema.parse({ email: "  Alice@Example.COM ", password: "longenough", name: " Alice " });
    assert.equal(parsed.email, "alice@example.com");
    assert.equal(parsed.name, "Alice");
  });

  it("register: rejects a short password and a bad email", () => {
    assert.throws(() => registerSchema.parse({ email: "a@example.com", password: "short", name: "A" }));
    assert.throws(() => registerSchema.parse({ email: "not-an-email", password: "longenough", name: "A" }));
  });

  it("register: a role sent by the client is dropped", () => {
    const parsed = registerSchema.parse({ email: "a@example.com", password: "longenough", name: "A", role: "admin" });
    assert.equal("role" in parsed, false);
  });

  it("login: accepts any non-empty password (we do not judge it, we check it)", () => {
    assert.doesNotThrow(() => loginSchema.parse({ email: "a@example.com", password: "x" }));
  });
});


describe("refresh tokens", () => {
  it("are random, and only the hash is meant to be stored", () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    assert.notEqual(a.token, b.token);
    assert.notEqual(a.token, a.hash);
    assert.equal(a.hash, hashRefreshToken(a.token)); // same token -> same hash (needed for lookup)
    assert.equal(a.hash.length, 64); // SHA-256 as hex
  });

  it("expire 7 days from now", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    assert.equal(refreshTokenExpiry(now).toISOString(), "2026-01-08T00:00:00.000Z");
  });
});