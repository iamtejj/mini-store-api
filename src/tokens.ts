// Access tokens: signed JWTs (HS256). Pure module: no database.
import { SignJWT, jwtVerify } from "jose";
import { UnauthorizedError } from "./errors.js";

export type Role = "customer" | "admin";
export interface AuthUser {
  id: number;
  role: Role;
}

export const ACCESS_TOKEN_SECONDS = 15 * 60;

function getSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be set and at least 32 characters long.");
  }
  return new TextEncoder().encode(secret);
}

// Call once at startup so a missing secret stops the server immediately,
// not at the first login.
export function assertAuthConfig(): void {
  getSecret();
}

export async function signAccessToken(user: AuthUser, ttlSeconds = ACCESS_TOKEN_SECONDS): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(user.id)) // "sub": who this token is about
    .setIssuedAt(now)
    .setExpirationTime(now + ttlSeconds) // "exp": after this moment the token is dead
    .sign(getSecret());
}

export async function verifyAccessToken(token: string): Promise<AuthUser> {
  try {
    // algorithms: only HS256 is accepted. This blocks the "alg: none" trick.
    const { payload } = await jwtVerify(token, getSecret(), { algorithms: ["HS256"] });
    const id = Number(payload.sub);
    const role = payload.role;
    if (!Number.isInteger(id) || (role !== "customer" && role !== "admin")) {
      throw new Error("unexpected token payload");
    }
    return { id, role };
  } catch {
    // Same answer for expired, tampered or garbage: the client only needs to know "not valid".
    throw new UnauthorizedError("INVALID_TOKEN", "Token is invalid or expired");
  }
}