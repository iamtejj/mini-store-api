// Refresh tokens: long random strings. Pure module: no database.
import { createHash, randomBytes } from "node:crypto";

export const REFRESH_TOKEN_DAYS = 7;

// The token is just 32 random bytes. It carries no information (unlike a JWT):
// the database is the only thing that knows what it means.
export function generateRefreshToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashRefreshToken(token) };
}

// SHA-256 is fine here (unlike for passwords): the input is 256 random bits,
// so there is nothing to guess and no need for a slow hash.
export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function refreshTokenExpiry(now = new Date()): Date {
  return new Date(now.getTime() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000);
}