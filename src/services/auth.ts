import { ConflictError, DuplicateEmailError, UnauthorizedError } from "../errors.js";
import { hashPassword, verifyPassword } from "../passwords.js";
import { createUser, findUserByEmail, type UserRow } from "../repositories/users.js";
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

export async function login(input: { email: string; password: string }) {
  const user = await findUserByEmail(input.email);
  const passwordOk = await verifyPassword(input.password, user ? user.passwordHash : await getDummyHash());

  // Same error for "no such email" and "wrong password": never tell an
  // attacker which of the two it was.
  if (!user || !passwordOk) {
    throw new UnauthorizedError("INVALID_CREDENTIALS", "Invalid email or password");
  }

  const accessToken = await signAccessToken({ id: user.id, role: user.role });
  return {
    accessToken,
    tokenType: "Bearer" as const,
    expiresIn: ACCESS_TOKEN_SECONDS,
    user: toPublicUser(user),
  };
}