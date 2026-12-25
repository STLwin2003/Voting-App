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
  SMTP_PORT: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.coerce.number().int().min(1).max(65535).default(587),
  ),
  SMTP_SECURE: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.enum(["true", "false"]).optional(),
  ),
  SMTP_USER: z.string().trim().min(1),
  SMTP_PASS: z.string().refine((v) => v.trim().length > 0, "SMTP_PASS is required"),
  SMTP_FROM: z.string().trim().min(1),
});

export type SmtpEnvironment = {
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER: string;
  SMTP_PASS: string;
  SMTP_FROM: string;
};

export function getSmtpConfigIssues(
  source: NodeJS.ProcessEnv = process.env,
): string[] {
  if (!source.SMTP_HOST?.trim()) return [];
  const result = smtpEnvSchema.safeParse(source);
  if (result.success) return [];
  return [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? "SMTP")))];
}

export function parseOptionalSmtpEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): SmtpEnvironment | null {
  if (!source.SMTP_HOST?.trim()) return null;
  const result = smtpEnvSchema.safeParse(source);
  if (!result.success) return null;
  const parsed = result.data;
  return {
    SMTP_HOST: parsed.SMTP_HOST,
    SMTP_PORT: parsed.SMTP_PORT,
    SMTP_SECURE:
      parsed.SMTP_SECURE === undefined
        ? parsed.SMTP_PORT === 465
        : parsed.SMTP_SECURE === "true",
    SMTP_USER: parsed.SMTP_USER,
    SMTP_PASS: parsed.SMTP_PASS,
    SMTP_FROM: parsed.SMTP_FROM,
  };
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

async function migrateLegacyVotingCodeIndexes(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  try {
    const votingCodes = db.collection("votingcodes");
    const indexes = await votingCodes.indexes();
    const legacyUserUnique = indexes.find(
      (idx) => idx.name === "userId_1" && idx.unique === true,
    );
    if (legacyUserUnique) {
      await votingCodes.dropIndex("userId_1");
      console.info("Dropped legacy votingcodes.userId_1 unique index for per-event uniqueness");
    }
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
    if (code !== 26 && code !== 27) {
      console.warn("Could not migrate legacy votingcodes indexes:", error);
    }
  }
}

async function migrateLegacyContestantIndexes(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  try {
    const contestants = db.collection("contestants");
    const indexes = await contestants.indexes();
    const legacyBibUnique = indexes.find(
      (idx) => idx.name === "bibNumber_1" && idx.unique === true,
    );
    if (legacyBibUnique) {
      await contestants.dropIndex("bibNumber_1");
      console.info(
        "Dropped legacy contestants.bibNumber_1 unique index for per-major/category uniqueness",
      );
    }
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
    if (code !== 26 && code !== 27) {
      console.warn("Could not migrate legacy contestants indexes:", error);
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
      await migrateLegacyVotingCodeIndexes();
      await migrateLegacyContestantIndexes();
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
