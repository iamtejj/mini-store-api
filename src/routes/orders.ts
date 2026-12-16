import { Router } from "express";
import type { Request, Response } from "express";
import { requireAuth } from "../middleware/authenticate.js";
import { idParamSchema } from "../schemas.js";
import { getOrderFor, listMyOrders } from "../services/orders.js";
import { placeOrderSchema } from "../order-schemas.js";
import { cancelOrder, placeOrder } from "../services/checkout.js";

const router = Router();

router.use(requireAuth);

router.get("/", async (req: Request, res: Response) => {
  res.json(await listMyOrders(req.user!));
});

router.get("/:id", async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  res.json(await getOrderFor(req.user!, id));
});

router.post("/", async (req: Request, res: Response) => {
  const input = placeOrderSchema.parse(req.body);
  const order = await placeOrder(req.user!, input);
  res.status(201).location(`/v1/orders/${order.id}`).json(order);
});

router.post("/:id/cancel", async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  res.json(await cancelOrder(req.user!, id));
});

export default router;