import { ConflictError, DuplicateEmailError, UnauthorizedError } from "../errors.js";
import { hashPassword, verifyPassword } from "../passwords.js";
import { generateRefreshToken, hashRefreshToken, refreshTokenExpiry } from "../refresh-tokens.js";
import {
  findRefreshTokenByHash,
  insertRefreshToken,
  revokeAllForUser,
  revokeIfActive,
} from "../repositories/refresh-tokens.js";
import { createUser, findUserByEmail, findUserById, type UserRow } from "../repositories/users.js";
import { ACCESS_TOKEN_SECONDS, signAccessToken, type Role } from "../tokens.js";

// What the API is allowed to show about a user. The password hash is NOT in here.
export interface PublicUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  createdAt: Date;
}

export function toPublicUser(user: UserRow): PublicUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt };
}

export async function register(input: { email: string; password: string; name: string }): Promise<PublicUser> {
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await createUser({ email: input.email, passwordHash, name: input.name });
    return toPublicUser(user);
  } catch (err) {
    if (err instanceof DuplicateEmailError) {
      throw new ConflictError("EMAIL_TAKEN", "This email is already registered");
    }
    throw err;
  }
}

// A real hash of a throwaway password. Used when the email does not exist, so
// that case does the same slow hashing work as a wrong password and
// response time does not reveal which emails are registered.
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword("not-a-real-password");
  return dummyHash;
}

// One access token (short, 15 min, not stored) + one refresh token (long, 7 days, stored hashed).
async function issueTokens(user: UserRow) {
  const accessToken = await signAccessToken({ id: user.id, role: user.role });
  const refresh = generateRefreshToken();
  await insertRefreshToken({ userId: user.id, tokenHash: refresh.hash, expiresAt: refreshTokenExpiry() });
  return {
    accessToken,
    refreshToken: refresh.token, // the ONLY time the plain token exists on our side
    tokenType: "Bearer" as const,
    expiresIn: ACCESS_TOKEN_SECONDS,
    user: toPublicUser(user),
  };
}

export async function login(input: { email: string; password: string }) {
  const user = await findUserByEmail(input.email);
  const passwordOk = await verifyPassword(input.password, user ? user.passwordHash : await getDummyHash());

  // Same error for "no such email" and "wrong password": never tell an
  // attacker which of the two it was.
  if (!user || !passwordOk) {
    throw new UnauthorizedError("INVALID_CREDENTIALS", "Invalid email or password");
  }
  return issueTokens(user);
}

// Rotation: every refresh token works exactly once. Using it returns a NEW pair
// and kills the old refresh token.
export async function refresh(refreshToken: string) {
  const row = await findRefreshTokenByHash(hashRefreshToken(refreshToken));
  if (!row) throw new UnauthorizedError("INVALID_REFRESH_TOKEN", "Refresh token is invalid");
  if (row.expiresAt.getTime() <= Date.now()) {
    throw new UnauthorizedError("INVALID_REFRESH_TOKEN", "Refresh token is invalid");
  }

  // Claim the token. False means it was already used or revoked: either a
  // double click, or a thief and the real user both holding the same token.
  // We cannot tell which, so we end every session of that user.
  const claimed = await revokeIfActive(row.id);
  if (!claimed) {
    await revokeAllForUser(row.userId);
    throw new UnauthorizedError("REFRESH_TOKEN_REUSED", "Refresh token was already used. Please log in again.");
  }

  const user = await findUserById(row.userId);
  if (!user) throw new UnauthorizedError("INVALID_REFRESH_TOKEN", "Refresh token is invalid");
  return issueTokens(user); // fresh role from the database, too
}

// Logout = revoke this refresh token. Always succeeds (idempotent): an unknown or
// already revoked token is not an error, the goal "this token is dead" is met.
export async function logout(refreshToken: string): Promise<void> {
  const row = await findRefreshTokenByHash(hashRefreshToken(refreshToken));
  if (row) await revokeIfActive(row.id);
}