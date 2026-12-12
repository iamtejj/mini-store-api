import { Router } from "express";
import type { Request, Response } from "express";
import { loginSchema, registerSchema } from "../schemas.js";
import { login, register } from "../services/auth.js";

const router = Router();

router.post("/register", async (req: Request, res: Response) => {
  const input = registerSchema.parse(req.body);
  res.status(201).json(await register(input));
});

router.post("/login", async (req: Request, res: Response) => {
  const input = loginSchema.parse(req.body);
  res.json(await login(input));
});

export default router;