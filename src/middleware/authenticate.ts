import type { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../errors.js";
import { verifyAccessToken, type AuthUser } from "../tokens.js";

// Teach TypeScript that after this middleware, req.user may exist.
declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
  }
}

// Reads "Authorization: Bearer <token>", verifies it, and puts the result on req.user.
// Any route registered after this middleware can trust req.user.
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    throw new UnauthorizedError("MISSING_TOKEN", "Send the header: Authorization: Bearer <token>");
  }
  req.user = await verifyAccessToken(header.slice("Bearer ".length));
  next();
}