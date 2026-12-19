// A tiny API client for tests: talks to the running test server under /v1.
import { pool } from "../src/db.js";

export async function send(
  baseUrl: string,
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  extraHeaders?: Record<string, string>,
) {
  const res = await fetch(`${baseUrl}/v1${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(extraHeaders ?? {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

export const PASSWORD = "correct-horse-1";

// Registers a user, optionally makes them admin (server side, like `npm run make-admin`), logs in.
export async function signUp(baseUrl: string, email: string, role: "customer" | "admin" = "customer") {
  const registered = await send(baseUrl, "POST", "/auth/register", { email, password: PASSWORD, name: email });
  if (role === "admin") await pool.query("UPDATE users SET role = 'admin' WHERE email = $1", [email]);
  const login = await send(baseUrl, "POST", "/auth/login", { email, password: PASSWORD });
  return { id: registered.body.id as number, token: login.body.accessToken as string };
}