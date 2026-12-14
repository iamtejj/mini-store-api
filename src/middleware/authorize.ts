import type { NextFunction, Request, Response } from "express";
import { ForbiddenError, UnauthorizedError } from "../errors.js";
import type { Role } from "../tokens.js";

// Use AFTER requireAuth: first "who are you" (401), then "may you" (403).
export function requireRole(...allowed: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) throw new UnauthorizedError("MISSING_TOKEN", "Log in first");
    if (!allowed.includes(req.user.role)) throw new ForbiddenError();
    next();
  };
}