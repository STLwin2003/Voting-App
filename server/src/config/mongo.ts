import mongoose from "mongoose";
import { z } from "zod";

const mongoEnvSchema = z.object({
  MONGODB_URI: z
    .string()
    .trim()
    .min(1, "MONGODB_URI is required")
    .refine(
      (v) => v.startsWith("mongodb://") || v.startsWith("mongodb+srv://"),
      "MONGODB_URI must start with mongodb:// or mongodb+srv://",
    ),
  MONGODB_DB_NAME: z.string().trim().min(1).default("university_voting"),
});

export type MongoEnvironment = z.infer<typeof mongoEnvSchema>;

export function parseMongoEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): MongoEnvironment {
  const result = mongoEnvSchema.safeParse(source);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((i) => String(i.path[0] ?? "MONGODB_URI")))];
    throw new Error(`Invalid MongoDB environment: ${fields.join(", ")}`);
  }
  return result.data;
}

const smtpEnvSchema = z.object({
  SMTP_HOST: z.string().trim().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  SMTP_USER: z.string().trim().min(1),
  SMTP_PASS: z.string().min(1),
  SMTP_FROM: z.string().trim().min(1),
});

export type SmtpEnvironment = z.infer<typeof smtpEnvSchema>;

export function parseOptionalSmtpEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): SmtpEnvironment | null {
  if (!source.SMTP_HOST?.trim()) return null;
  const result = smtpEnvSchema.safeParse(source);
  if (!result.success) return null;
  return result.data;
}

let connectPromise: Promise<typeof mongoose> | null = null;

const PARTIAL_UNIQUE_USER_INDEXES = [
  { name: "email_1", field: "email" },
  { name: "rollNumber_1", field: "rollNumber" },
  { name: "normalizedAdminName_1", field: "normalizedAdminName" },
] as const;

function hasStringTypePartialFilter(
  index: { unique?: boolean; partialFilterExpression?: Record<string, unknown> },
  field: string,
): boolean {
  const pfe = index.partialFilterExpression;
  if (index.unique !== true || !pfe || Object.keys(pfe).length !== 1) return false;
  const fieldFilter = pfe[field];
  return (
    typeof fieldFilter === "object" &&
    fieldFilter !== null &&
    Object.keys(fieldFilter).length === 1 &&
    "$type" in fieldFilter &&
    fieldFilter.$type === "string"
  );
}

async function migrateLegacyUserIndexes(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  try {
    const users = db.collection("users");
    const indexes = await users.indexes();
    for (const spec of PARTIAL_UNIQUE_USER_INDEXES) {
      const existing = indexes.find((idx) => idx.name === spec.name);
      if (existing && !hasStringTypePartialFilter(existing, spec.field)) {
        await users.dropIndex(spec.name);
        console.info(`Dropped legacy users.${spec.name} index for partial-filter recreation`);
      }
    }
  } catch (error: unknown) {
    // Ignore when collection does not exist yet (code 26 = NamespaceNotFound)
    // or index was already dropped concurrently (code 27 = IndexNotFound)
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
    if (code !== 26 && code !== 27) {
      console.warn("Could not migrate legacy users indexes:", error);
    }
  }
}

export async function connectMongo(
  source: NodeJS.ProcessEnv = process.env,
): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (connectPromise) return connectPromise;

  const { MONGODB_URI, MONGODB_DB_NAME } = parseMongoEnvironment(source);
  connectPromise = mongoose
    .connect(MONGODB_URI, {
      dbName: MONGODB_DB_NAME,
      serverSelectionTimeoutMS: 10_000,
    })
    .then(async (conn) => {
      await migrateLegacyUserIndexes();
      return conn;
    })
    .catch((error: unknown) => {
      connectPromise = null;
      throw error;
    });
  return connectPromise;
}

export async function closeMongo(): Promise<void> {
  connectPromise = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export async function checkMongoHealth(): Promise<{
  connected: boolean;
  readyState: number;
}> {
  if (mongoose.connection.readyState !== 1) {
    return { connected: false, readyState: mongoose.connection.readyState };
  }
  try {
    await mongoose.connection.db?.admin().ping();
    return { connected: true, readyState: mongoose.connection.readyState };
  } catch {
    return { connected: false, readyState: mongoose.connection.readyState };
  }
}
