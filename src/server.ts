import app from "./app.js";
import { pool } from "./db.js";
import { assertAuthConfig } from "./tokens.js";

assertAuthConfig(); // stop right now if JWT_SECRET is missing or too short

const port = Number(process.env.PORT ?? 3001);

const server = app.listen(port, () => {
  console.log(`mini-store-api listening on port ${port}`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(async (err) => {
    // runs when every connection has ended
    try {
      await pool.end();
    } catch (error) {
      console.error("error while closing database pool", error);
    }
    process.exit(err ? 1 : 0);
  });

  // safety net
  setTimeout(() => {
    console.error("forced shutdown after timeout");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));