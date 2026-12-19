// Helpers for idempotency keys. Pure module: no database.
import { createHash } from "node:crypto";
import { AppError } from "./errors.js";

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

// Reads the Idempotency-Key header value. UUIDs work well as keys.
export function parseIdempotencyKey(header: string | undefined): string {
  if (header === undefined || header === "") {
    throw new AppError(
      400,
      "IDEMPOTENCY_KEY_REQUIRED",
      "Send an Idempotency-Key header (a random value, for example a UUID)",
    );
  }
  if (!KEY_PATTERN.test(header)) {
    throw new AppError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Idempotency-Key must be 8 to 128 characters: letters, digits, - or _",
    );
  }
  return header;
}

// JSON with the object keys sorted, so {"a":1,"b":2} and {"b":2,"a":1} give the same text.
function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const parts = Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`);
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(value);
}

// A short fingerprint of "what the client asked for". Stored next to the key, so a key
// reused for a DIFFERENT request is detected instead of silently replaying a wrong answer.
export function fingerprint(method: string, path: string, body: unknown): string {
  return createHash("sha256").update(`${method} ${path} ${stableStringify(body)}`).digest("hex");
}