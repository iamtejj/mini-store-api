import { Router } from "express";
import type { Request, Response } from "express";
import { UnauthorizedError } from "../errors.js";
import { requireAuth } from "../middleware/authenticate.js";
import { findUserById } from "../repositories/users.js";
import { toPublicUser } from "../services/auth.js";

const router = Router();

// Every route in this file needs a valid token.
router.use(requireAuth);

router.get("/", async (req: Request, res: Response) => {
  // The token only proves who they WERE when it was issued. Load the user again,
  // so a deleted user stops working even while their token is still valid.
  const user = await findUserById(req.user!.id);
  if (!user) throw new UnauthorizedError("INVALID_TOKEN", "Token is invalid or expired");
  res.json(toPublicUser(user));
});

export default router;