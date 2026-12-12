// Starts the real Express app on a random free port for API tests.
import type { AddressInfo } from "node:net";
import app from "../src/app.js";

export function startTestServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      // port 0 = "pick any free port for me"
      const { port } = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections(); // do not wait for idle keep-alive sockets
            server.close(() => done());
          }),
      });
    });
  });
}