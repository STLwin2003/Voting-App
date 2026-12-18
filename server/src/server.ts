import { createServer } from "node:http";
import { app } from "./app.js";
import { env } from "./config/env.js";
import { parseAuthEnvironment } from "./config/env.js";
import { closeDatabase } from "./db/index.js";
import { startSessionExpiryScheduler } from "./modules/sessions/sessions.scheduler.js";

const server = createServer(app);
let shuttingDown = false;
const stopSessionExpiryScheduler = process.env.DATABASE_URL?.trim()
  ? startSessionExpiryScheduler()
  : async () => undefined;

parseAuthEnvironment();

server.listen(env.port, () => {
  console.info(`Voting system API listening on port ${env.port}`);
});

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`${signal} received; closing HTTP server`);

  const timeout = setTimeout(() => {
    console.error("Graceful shutdown timed out");
    process.exit(1);
  }, 10_000);
  timeout.unref();

  server.close((error) => {
    clearTimeout(timeout);
    void stopSessionExpiryScheduler()
      .then(() => closeDatabase())
      .then(() => {
        if (error) {
          console.error("Error while closing HTTP server", error);
          process.exitCode = 1;
        } else {
          process.exitCode = 0;
        }
      })
      .catch((databaseError: unknown) => {
        void databaseError;
        console.error("Error while closing database connection");
        process.exitCode = 1;
      });
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
