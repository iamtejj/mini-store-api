import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/db.js";
import { closeConnections, createOrderWithItems, createProduct, resetData } from "./helpers.js";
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

async function send(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${baseUrl}/v1${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const PASSWORD = "correct-horse-1";

// Registers a user and logs in. Returns everything a test may need.
async function signUp(email: string) {
  const registered = await send("POST", "/auth/register", { email, password: PASSWORD, name: email });
  const login = await send("POST", "/auth/login", { email, password: PASSWORD });
  return {
    id: registered.body.id as number,
    email,
    accessToken: login.body.accessToken as string,
    refreshToken: login.body.refreshToken as string,
  };
}

// Admins are made from the server side, never through the API.
async function makeAdmin(email: string) {
  await pool.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
}

describe("refresh tokens", () => {
  it("login returns a refresh token, and the database stores only its hash", async () => {
    const alice = await signUp("alice@example.com");
    assert.ok(alice.refreshToken.length >= 20);
    const { rows } = await pool.query("SELECT token_hash FROM refresh_tokens");
    assert.equal(rows.length, 1);
    assert.notEqual(rows[0].token_hash, alice.refreshToken);
  });

  it("refresh returns a NEW pair, and the new access token works", async () => {
    const alice = await signUp("alice@example.com");
    const { status, body } = await send("POST", "/auth/refresh", { refreshToken: alice.refreshToken });
    assert.equal(status, 200);
    assert.notEqual(body.refreshToken, alice.refreshToken);
    assert.equal((await send("GET", "/me", undefined, body.accessToken)).status, 200);
  });

  it("a refresh token works only once; using it again is reuse and kills every session", async () => {
    const alice = await signUp("alice@example.com");
    const first = await send("POST", "/auth/refresh", { refreshToken: alice.refreshToken });
    assert.equal(first.status, 200);

    const reuse = await send("POST", "/auth/refresh", { refreshToken: alice.refreshToken });
    assert.equal(reuse.status, 401);
    assert.equal(reuse.body.error.code, "REFRESH_TOKEN_REUSED");

    // The NEW token from the first refresh was revoked as well.
    const newer = await send("POST", "/auth/refresh", { refreshToken: first.body.refreshToken });
    assert.equal(newer.status, 401);
  });

  it("two requests with the same token at the same moment: exactly one wins", async () => {
    const alice = await signUp("alice@example.com");
    const results = await Promise.all([
      send("POST", "/auth/refresh", { refreshToken: alice.refreshToken }),
      send("POST", "/auth/refresh", { refreshToken: alice.refreshToken }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  });

  it("rejects an unknown token", async () => {
    const { status, body } = await send("POST", "/auth/refresh", { refreshToken: "x".repeat(43) });
    assert.equal(status, 401);
    assert.equal(body.error.code, "INVALID_REFRESH_TOKEN");
  });

  it("rejects an expired token", async () => {
    const alice = await signUp("alice@example.com");
    await pool.query("UPDATE refresh_tokens SET expires_at = now() - interval '1 minute'");
    const { status } = await send("POST", "/auth/refresh", { refreshToken: alice.refreshToken });
    assert.equal(status, 401);
  });

  it("the new access token carries the CURRENT role", async () => {
    const alice = await signUp("alice@example.com");
    assert.equal((await send("GET", "/admin/users", undefined, alice.accessToken)).status, 403);

    await makeAdmin("alice@example.com");
    // The old access token still says "customer" until it expires...
    assert.equal((await send("GET", "/admin/users", undefined, alice.accessToken)).status, 403);
    // ...but refreshing reads the role from the database again.
    const refreshed = await send("POST", "/auth/refresh", { refreshToken: alice.refreshToken });
    assert.equal((await send("GET", "/admin/users", undefined, refreshed.body.accessToken)).status, 200);
  });
});

describe("logout", () => {
  it("revokes the refresh token (204), so it cannot be used again", async () => {
    const alice = await signUp("alice@example.com");
    assert.equal((await send("POST", "/auth/logout", { refreshToken: alice.refreshToken })).status, 204);
    assert.equal((await send("POST", "/auth/refresh", { refreshToken: alice.refreshToken })).status, 401);
  });

  it("is safe to repeat, and safe with an unknown token", async () => {
    const alice = await signUp("alice@example.com");
    await send("POST", "/auth/logout", { refreshToken: alice.refreshToken });
    assert.equal((await send("POST", "/auth/logout", { refreshToken: alice.refreshToken })).status, 204);
    assert.equal((await send("POST", "/auth/logout", { refreshToken: "y".repeat(43) })).status, 204);
  });

  it("the access token keeps working until it expires (the JWT trade-off)", async () => {
    const alice = await signUp("alice@example.com");
    await send("POST", "/auth/logout", { refreshToken: alice.refreshToken });
    assert.equal((await send("GET", "/me", undefined, alice.accessToken)).status, 200);
  });
});

describe("authorization: roles", () => {
  it("/admin/users: 401 without a token, 403 for a customer, 200 for an admin", async () => {
    const alice = await signUp("alice@example.com");
    assert.equal((await send("GET", "/admin/users")).status, 401);
    const forbidden = await send("GET", "/admin/users", undefined, alice.accessToken);
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.error.code, "FORBIDDEN");

    await makeAdmin("alice@example.com");
    const admin = await send("POST", "/auth/login", { email: "alice@example.com", password: PASSWORD });
    const ok = await send("GET", "/admin/users", undefined, admin.body.accessToken);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.length, 1);
    assert.equal("passwordHash" in ok.body[0], false);
  });
});

describe("authorization: ownership", () => {
  async function twoCustomersWithOrders() {
    const alice = await signUp("alice@example.com");
    const bob = await signUp("bob@example.com");
    const pen = await createProduct("PEN", 100);
    const aliceOrder = await createOrderWithItems(alice.id, [{ productId: pen, quantity: 2 }]);
    const bobOrder = await createOrderWithItems(bob.id, [{ productId: pen, quantity: 1 }]);
    return { alice, bob, aliceOrder, bobOrder };
  }

  it("GET /orders needs a token and lists only your own orders", async () => {
    const { alice, aliceOrder } = await twoCustomersWithOrders();
    assert.equal((await send("GET", "/orders")).status, 401);
    const { body } = await send("GET", "/orders", undefined, alice.accessToken);
    assert.deepEqual(body.map((o: { id: number }) => o.id), [aliceOrder]);
  });

  it("you can open your own order", async () => {
    const { alice, aliceOrder } = await twoCustomersWithOrders();
    const { status, body } = await send("GET", `/orders/${aliceOrder}`, undefined, alice.accessToken);
    assert.equal(status, 200);
    assert.equal(body.totalCents, 200);
  });

  it("someone else's order looks exactly like an order that does not exist (404)", async () => {
    const { alice, bobOrder } = await twoCustomersWithOrders();
    const others = await send("GET", `/orders/${bobOrder}`, undefined, alice.accessToken);
    const missing = await send("GET", "/orders/999999", undefined, alice.accessToken);
    assert.equal(others.status, 404);
    assert.deepEqual(others.body, missing.body);
  });

  it("an admin can open anyone's order", async () => {
    const { alice, bobOrder } = await twoCustomersWithOrders();
    await makeAdmin("alice@example.com");
    const login = await send("POST", "/auth/login", { email: alice.email, password: PASSWORD });
    const { status } = await send("GET", `/orders/${bobOrder}`, undefined, login.body.accessToken);
    assert.equal(status, 200);
  });

  it("a bad order id is a 400", async () => {
    const { alice } = await twoCustomersWithOrders();
    assert.equal((await send("GET", "/orders/abc", undefined, alice.accessToken)).status, 400);
  });
});