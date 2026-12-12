// Password hashing with scrypt from Node's built-in crypto (no extra package).
// Pure module: no database, no network.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// scrypt cost settings. They are stored INSIDE every hash, so you can raise
// them later and old hashes still verify with the settings they were made with.
const N = 16384; // CPU/memory cost (a power of two). Raise it in production.
const R = 8;
const P = 1;
const KEY_LENGTH = 64;

function derive(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // maxmem must be above 128 * n * r bytes or Node refuses to run.
    scrypt(password, salt, KEY_LENGTH, { N: n, r, p, maxmem: 256 * n * r }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

// Result looks like: scrypt$16384$8$1$<salt>$<hash>
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16); // random per password: same password, different hash
  const key = await derive(password, salt, N, R, P);
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts as [string, string, string, string, string, string];

  const expected = Buffer.from(hashB64, "base64");
  const actual = await derive(password, Buffer.from(saltB64, "base64"), Number(n), Number(r), Number(p));
  // timingSafeEqual takes the same time wherever the first difference is,
  // so an attacker cannot learn the hash byte by byte from response times.
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}