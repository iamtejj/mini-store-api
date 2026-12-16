// Request schemas for the products API. Pure code: no database.
import { z } from "zod";

const sku = z.string().trim().toUpperCase().min(1).max(64); // "pen-1" and "PEN-1" are the same sku
const name = z.string().trim().min(1).max(200);
const description = z.string().trim().max(2000);
// Money is a whole number of cents: 9.99 is rejected, 999 is accepted.
const priceCents = z.number().int().min(0).max(100_000_000);
const stock = z.number().int().min(0).max(1_000_000);

// POST /products: everything required except the ones with a default.
export const createProductSchema = z.object({
  sku,
  name,
  description: description.default(""),
  priceCents,
  stock: stock.default(0),
  isActive: z.boolean().default(true),
});

// PATCH /products/:id: every field optional, but at least one must be present.
export const updateProductSchema = z
  .object({
    sku: sku.optional(),
    name: name.optional(),
    description: description.optional(),
    priceCents: priceCents.optional(),
    stock: stock.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: "Send at least one field to change",
  });

// Query strings are always text, so numbers are coerced and booleans are spelled out.
const queryBoolean = z.enum(["true", "false"]).transform((v) => v === "true");

export const listProductsQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  inStock: queryBoolean.optional(),
  includeInactive: queryBoolean.optional(),
  sort: z.enum(["price", "name", "createdAt"]).default("createdAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;