import { sql } from "drizzle-orm";
import { getDatabase } from "../../db/index.js";

export async function checkDatabaseConnection(): Promise<void> {
  await getDatabase().execute(sql`select 1`);
}
