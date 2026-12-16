import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db.js";
import { signAccessToken } from "../src/tokens.js";
import { closeConnections, resetData } from "./helpers.js";
import { startTestServer } from "./server.js";

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, close: stop } = await startTestServer());
});
beforeEach(resetData);
after(async () => {
  await stop();
  await closeConnections();
});

// Small helper: send JSON, get back status and parsed body.
async function send(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${baseUrl}/v1${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

const alice = { email: "alice@example.com", password: "correct-horse-1", name: "Alice" };

async function registerAndLogin(user = alice) {
  await send("POST", "/auth/register", user);
  const { body } = await send("POST", "/auth/login", { email: user.email, password: user.password });
  return body.accessToken as string;
}

describe("POST /auth/register", () => {
  it("creates a customer and never returns the password or its hash", async () => {
    const { status, body } = await send("POST", "/auth/register", alice);
    assert.equal(status, 201);
    assert.equal(body.email, "alice@example.com");
    assert.equal(body.role, "customer");
    assert.equal("password" in body, false);
    assert.equal("passwordHash" in body, false);
    assert.equal("password_hash" in body, false);
  });

  it("stores a hash in the database, not the password", async () => {
    await send("POST", "/auth/register", alice);
    const { rows } = await pool.query("SELECT password_hash FROM users");
    assert.ok(rows[0].password_hash.startsWith("scrypt$"));
    assert.ok(!rows[0].password_hash.includes(alice.password));
  });

  it("rejects a duplicate email, even with different letter case (409)", async () => {
    await send("POST", "/auth/register", alice);
    const { status, body } = await send("POST", "/auth/register", { ...alice, email: "ALICE@example.com" });
    assert.equal(status, 409);
    assert.equal(body.error.code, "EMAIL_TAKEN");
  });

  it("rejects bad input (400)", async () => {
    const short = await send("POST", "/auth/register", { ...alice, password: "short" });
    assert.equal(short.status, 400);
    assert.equal(short.body.error.code, "VALIDATION_ERROR");
    const badEmail = await send("POST", "/auth/register", { ...alice, email: "nope" });
    assert.equal(badEmail.status, 400);
  });

  it("ignores a role sent by the client (no self-made admins)", async () => {
    const { body } = await send("POST", "/auth/register", { ...alice, role: "admin" });
    assert.equal(body.role, "customer");
  });
});

describe("POST /auth/login", () => {
  it("returns a bearer token for the right credentials", async () => {
    await send("POST", "/auth/register", alice);
    const { status, body } = await send("POST", "/auth/login", { email: alice.email, password: alice.password });
    assert.equal(status, 200);
    assert.equal(body.tokenType, "Bearer");
    assert.equal(body.expiresIn, 900);
    assert.equal(typeof body.accessToken, "string");
    assert.equal(body.user.email, alice.email);
  });

  it("matches the email ignoring letter case", async () => {
    await send("POST", "/auth/register", alice);
    const { status } = await send("POST", "/auth/login", { email: "ALICE@EXAMPLE.COM", password: alice.password });
    assert.equal(status, 200);
  });

  it("wrong password and unknown email give the SAME 401 answer", async () => {
    await send("POST", "/auth/register", alice);
    const wrongPassword = await send("POST", "/auth/login", { email: alice.email, password: "wrong-password" });
    const unknownEmail = await send("POST", "/auth/login", { email: "nobody@example.com", password: "whatever-1" });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.deepEqual(wrongPassword.body, unknownEmail.body);
    assert.equal(wrongPassword.body.error.code, "INVALID_CREDENTIALS");
  });
});

describe("GET /me (protected route)", () => {
  it("returns the profile for a valid token", async () => {
    const token = await registerAndLogin();
    const { status, body } = await send("GET", "/me", undefined, token);
    assert.equal(status, 200);
    assert.equal(body.email, alice.email);
  });

  it("401 MISSING_TOKEN without a token", async () => {
    const { status, body } = await send("GET", "/me");
    assert.equal(status, 401);
    assert.equal(body.error.code, "MISSING_TOKEN");
  });

  it("401 INVALID_TOKEN for garbage", async () => {
    const { status, body } = await send("GET", "/me", undefined, "not.a.token");
    assert.equal(status, 401);
    assert.equal(body.error.code, "INVALID_TOKEN");
  });

  it("401 for an expired token", async () => {
    await send("POST", "/auth/register", alice);
    const { rows } = await pool.query("SELECT id FROM users");
    const expired = await signAccessToken({ id: Number(rows[0].id), role: "customer" }, -10);
    const { status } = await send("GET", "/me", undefined, expired);
    assert.equal(status, 401);
  });

  it("401 when the user was deleted after the token was issued", async () => {
    const token = await registerAndLogin();
    await pool.query("DELETE FROM users");
    const { status } = await send("GET", "/me", undefined, token);
    assert.equal(status, 401);
  });
});

describe("errors", () => {
  it("400 for malformed JSON, 404 for an unknown route", async () => {
    const res = await fetch(`${baseUrl}/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ not json",
    });
    assert.equal(res.status, 400);
    assert.equal((await send("GET", "/nope")).status, 404);
  });
});