import { Router } from "express";
import adminRouter from "./admin.js";
import authRouter from "./auth.js";
import meRouter from "./me.js";
import ordersRouter from "./orders.js";
import productsRouter from "./products.js"; 

// Version 1 of the public API. A breaking change later becomes /v2 and /v1 keeps working.
const v1 = Router();
v1.use("/auth", authRouter);
v1.use("/me", meRouter);
v1.use("/products", productsRouter);
v1.use("/orders", ordersRouter);
v1.use("/admin", adminRouter);

export default v1; 