import express from "express";
import type { Request, Response } from "express";
import { NotFoundError } from "./errors.js";
import { errorHandler } from "./middleware/error-handler.js";
import authRouter from "./routes/auth.js";
import meRouter from "./routes/me.js";
import ordersRouter from "./routes/orders.js";
import adminRouter from "./routes/admin.js";

const app = express();
app.use(express.json());

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

app.use("/auth", authRouter);
app.use("/me", meRouter);
app.use("/orders", ordersRouter);
app.use("/admin", adminRouter);

// Unknown routes -> 404 through the error handler
app.use((_req: Request, _res: Response) => {
  throw new NotFoundError("Route not found");
});

// Must be registered last
app.use(errorHandler);

export default app;