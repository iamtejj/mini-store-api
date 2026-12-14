import { Router } from "express";
import type { Request, Response } from "express";
import { loginSchema, refreshSchema, registerSchema } from "../schemas.js";
import { login, logout, refresh, register } from "../services/auth.js";

const router = Router();

router.post("/register", async (req: Request, res: Response) => {
  const input = registerSchema.parse(req.body);
  res.status(201).json(await register(input));
});

router.post("/login", async (req: Request, res: Response) => {
  const input = loginSchema.parse(req.body);
  res.json(await login(input));
});

router.post("/refresh", async (req: Request, res: Response) => {
  const { refreshToken } = refreshSchema.parse(req.body);
  res.json(await refresh(refreshToken));
});

router.post("/logout", async (req: Request, res: Response) => {
  const { refreshToken } = refreshSchema.parse(req.body);
  await logout(refreshToken);
  res.status(204).end();
});

export default router;