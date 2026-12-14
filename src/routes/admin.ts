import { Router } from "express";
import type { Request, Response } from "express";
import { requireAuth } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/authorize.js";
import { listUsers } from "../repositories/users.js";
import { toPublicUser } from "../services/auth.js";

const router = Router();

// Order matters: first prove who you are (401), then check the role (403).
router.use(requireAuth, requireRole("admin"));

router.get("/users", async (_req: Request, res: Response) => {
  const users = await listUsers(50);
  res.json(users.map(toPublicUser));
});

export default router;