import { Router } from "express";
import type { Request, Response } from "express";
import { requireAuth } from "../middleware/authenticate.js";
import { idParamSchema } from "../schemas.js";
import { getOrderFor, listMyOrders } from "../services/orders.js";

const router = Router();

router.use(requireAuth);

router.get("/", async (req: Request, res: Response) => {
  res.json(await listMyOrders(req.user!));
});

router.get("/:id", async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  res.json(await getOrderFor(req.user!, id));
});

export default router;