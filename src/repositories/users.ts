import { pool, type Db } from "../db.js";
import { DuplicateEmailError } from "../errors.js";
import type { Role } from "../tokens.js";

export interface UserRow {
  id: number;
  email: string;
  name: string;
  role: Role;
  passwordHash: string;
  createdAt: Date;
}

interface DbUser {
  id: string; // BIGINT arrives as a string
  email: string;
  name: string;
  role: Role;
  password_hash: string;
  created_at: Date;
}

function toUserRow(r: DbUser): UserRow {
  return {
    id: Number(r.id),
    email: r.email,
    name: r.name,
    role: r.role,
    passwordHash: r.password_hash,
    createdAt: r.created_at,
  };
}

export async function createUser(
  input: { email: string; passwordHash: string; name: string },
  db: Db = pool,
): Promise<UserRow> {
  try {
    const { rows } = await db.query<DbUser>(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, role, password_hash, created_at`,
      [input.email, input.passwordHash, input.name],
    );
    return toUserRow(rows[0]!);
  } catch (err) {
    // 23505 = unique_violation (the lower(email) index from Day 1)
    if ((err as { code?: string }).code === "23505") throw new DuplicateEmailError(input.email);
    throw err;
  }
}

// lower() on both sides matches the unique index on lower(email), so this lookup uses it.
export async function findUserByEmail(email: string, db: Db = pool): Promise<UserRow | null> {
  const { rows } = await db.query<DbUser>(
    `SELECT id, email, name, role, password_hash, created_at
     FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  return rows[0] ? toUserRow(rows[0]) : null;
}

export async function findUserById(id: number, db: Db = pool): Promise<UserRow | null> {
  const { rows } = await db.query<DbUser>(
    `SELECT id, email, name, role, password_hash, created_at FROM users WHERE id = $1`,
    [id],
  );
  return rows[0] ? toUserRow(rows[0]) : null;
}


export async function listUsers(limit: number, db: Db = pool): Promise<UserRow[]> {
  const { rows } = await db.query<DbUser>(
    `SELECT id, email, name, role, password_hash, created_at FROM users ORDER BY id LIMIT $1`,
    [limit],
  );
  return rows.map(toUserRow);
}