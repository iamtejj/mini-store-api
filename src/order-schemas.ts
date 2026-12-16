// Request schemas for placing orders. Pure code: no database.
import { z } from "zod";

const orderItem = z.object({
  productId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(100),
});

export const placeOrderSchema = z.object({
  items: z
    .array(orderItem)
    .min(1)
    .max(50)
    // The same product twice is ambiguous ("2 + 3" or "3"?). Make the client send one line with the total.
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, {
      message: "Each product may appear only once; increase its quantity instead",
    }),
});

export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;