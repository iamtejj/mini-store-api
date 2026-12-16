import express from "express";
import type { Request, Response } from "express";
import { NotFoundError } from "./errors.js";
import { errorHandler } from "./middleware/error-handler.js";
import v1Router from "./routes/index.js";

const app = express();
app.use(express.json());

// Not versioned: it belongs to the platform (load balancers, Docker), not to the API contract.
app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

app.use("/v1", v1Router);

// Unknown routes -> 404 through the error handler
app.use((_req: Request, _res: Response) => {
  throw new NotFoundError("Route not found");
});

// Must be registered last
app.use(errorHandler);

export default app;