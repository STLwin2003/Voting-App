import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
});

const parsedEnv = envSchema.parse(process.env);

export const env = {
  nodeEnv: parsedEnv.NODE_ENV,
  port: parsedEnv.PORT,
  corsOrigins: parsedEnv.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};

const databaseEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .trim()
    .min(1, "DATABASE_URL is required")
    .url("DATABASE_URL must be a valid PostgreSQL connection URL")
    .refine((value) => {
      const normalized = value.toLowerCase();
      return normalized.startsWith("postgres://") || normalized.startsWith("postgresql://");
    }, "DATABASE_URL must use the postgres or postgresql protocol"),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
});

export type DatabaseEnvironment = z.infer<typeof databaseEnvSchema>;

export function parseDatabaseEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): DatabaseEnvironment {
  return databaseEnvSchema.parse(source);
}
