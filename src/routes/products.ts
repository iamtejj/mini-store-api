import { Router } from "express";
import type { Request, Response } from "express";
import { optionalAuth, requireAuth } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/authorize.js";
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from "../product-schemas.js";
import { idParamSchema } from "../schemas.js";
import { changeProduct, createProduct, getProduct, listCatalog, removeProduct } from "../services/products.js";

const router = Router();
const adminOnly = [requireAuth, requireRole("admin")];

// Public: anyone can browse. optionalAuth lets a logged-in admin see more.
router.get("/", optionalAuth, async (req: Request, res: Response) => {
  const query = listProductsQuerySchema.parse(req.query);
  res.json(await listCatalog(query, req.user));
});

router.get("/:id", optionalAuth, async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  res.json(await getProduct(id, req.user));
});

// 201 Created + a Location header that says where the new resource lives.
router.post("/", ...adminOnly, async (req: Request, res: Response) => {
  const input = createProductSchema.parse(req.body);
  const product = await createProduct(input);
  res.status(201).location(`/v1/products/${product.id}`).json(product);
});

// PATCH = change only the fields that were sent.
router.patch("/:id", ...adminOnly, async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  const patch = updateProductSchema.parse(req.body);
  res.json(await changeProduct(id, patch));
});

// DELETE hides the product (is_active = false). Repeating it is harmless: still 204.
router.delete("/:id", ...adminOnly, async (req: Request, res: Response) => {
  const { id } = idParamSchema.parse(req.params);
  await removeProduct(id);
  res.status(204).end();
});

export default router;