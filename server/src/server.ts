import { createServer } from "node:http";
import { app } from "./app.js";
import { env, parseAuthEnvironment } from "./config/env.js";
import { closeMongo, connectMongo } from "./config/mongo.js";
import { UserModel } from "./models/index.js";

let shuttingDown = false;
const server = createServer(app);

async function start(): Promise<void> {
  parseAuthEnvironment();
  if (process.env.MONGODB_URI?.trim()) {
    await connectMongo();
    await UserModel.createIndexes();
    console.info("Connected to MongoDB via Mongoose");
  } else {
    console.warn("MONGODB_URI is not set; starting API without an active MongoDB connection");
  }
  server.listen(env.port, () => {
    console.info(`University Gala Voting API (MVC / MongoDB) listening on port ${env.port}`);
  });
}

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
    void closeMongo()
      .then(() => {
        if (error) {
          console.error("Error while closing HTTP server", error);
          process.exitCode = 1;
        } else {
          process.exitCode = 0;
        }
      })
      .catch(() => {
        console.error("Error while closing MongoDB connection");
        process.exitCode = 1;
      });
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

void start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Failed to start API server");
  process.exit(1);
});
