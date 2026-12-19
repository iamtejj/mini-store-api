import { z } from "zod";

export const payOrderSchema = z.object({
  paymentToken: z.string().trim().min(1).max(100),
});

export type PayOrderInput = z.infer<typeof payOrderSchema>;