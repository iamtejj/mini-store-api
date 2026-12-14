// Request-validation schemas. Pure code: no database, so they are easy to unit test.
import { z } from "zod";

const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export const registerSchema = z.object({
  // trim + lowercase FIRST, then check it is an email: " Alice@X.com " becomes "alice@x.com".
  email: emailSchema,
  // Long passwords are fine; very long ones are a denial-of-service risk (hashing costs CPU).
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(100),
  // NO role field on purpose: a client must never choose its own role.
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});


export const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});