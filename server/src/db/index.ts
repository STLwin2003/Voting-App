import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { withSafeDatabaseSsl } from "../config/database.js";
import { env } from "../config/env.js";
import {
  parseDatabaseEnvironment,
  type DatabaseEnvironment,
} from "../config/env.js";
import * as schema from "./schema/index.js";

export type Database = PostgresJsDatabase<typeof schema>;

export interface DatabaseConnection {
  db: Database;
  close: () => Promise<void>;
}

export function createDatabaseConnection(
  config: DatabaseEnvironment,
  nodeEnv: string = env.nodeEnv,
): DatabaseConnection {
  const client = postgres(withSafeDatabaseSsl(config.DATABASE_URL, nodeEnv), {
    max: config.DATABASE_POOL_MAX,
    idle_timeout: 20,
    connect_timeout: 10,
  });

  return {
    db: drizzle(client, { schema }),
    close: () => client.end({ timeout: 5 }),
  };
}

let databaseConnection: DatabaseConnection | undefined;

export function getDatabase(): Database {
  databaseConnection ??= createDatabaseConnection(
    parseDatabaseEnvironment(process.env),
    env.nodeEnv,
  );
  return databaseConnection.db;
}

export async function closeDatabase(): Promise<void> {
  const connection = databaseConnection;
  databaseConnection = undefined;
  await connection?.close();
}
