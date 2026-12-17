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
  const result = databaseEnvSchema.safeParse(source);
  if (!result.success) {
    const invalidFields = [
      ...new Set(
        result.error.issues
          .map((issue) => issue.path[0])
          .filter((field): field is string => typeof field === "string"),
      ),
    ];
    throw new Error(`Invalid database environment: ${invalidFields.join(", ")}`);
  }
  return result.data;
}

const authEnvSchema = z.object({
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().trim().min(1).default("campus-crown-api"),
  JWT_AUDIENCE: z.string().trim().min(1).default("campus-crown-client"),
  ACCESS_TOKEN_TTL: z
    .string()
    .regex(/^\d+[smhd]$/)
    .refine((value) => {
      const lifetime = tokenTtlMilliseconds(value);
      return lifetime >= 1_000 && lifetime <= 86_400_000;
    })
    .default("15m"),
  REFRESH_TOKEN_TTL: z
    .string()
    .regex(/^\d+[smhd]$/)
    .refine((value) => {
      const lifetime = tokenTtlMilliseconds(value);
      return lifetime >= 1_000 && lifetime <= 90 * 86_400_000;
    })
    .default("30d"),
  AUTH_COOKIE_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .default("voting_refresh_token"),
  AUTH_COOKIE_SAME_SITE: z.enum(["strict", "lax", "none"]).default("lax"),
  AUTH_COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  AUTH_COOKIE_DOMAIN: z.string().trim().min(1).optional(),
});

function tokenTtlMilliseconds(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  const amount = Number(match?.[1]);
  const unit = match?.[2];
  const multiplier =
    unit === "s"
      ? 1_000
      : unit === "m"
        ? 60_000
        : unit === "h"
          ? 3_600_000
          : unit === "d"
            ? 86_400_000
            : 0;
  return amount * multiplier;
}

export type AuthEnvironment = {
  jwtAccessSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTokenTtl: string;
  refreshTokenTtl: string;
  cookieName: string;
  cookieSameSite: "strict" | "lax" | "none";
  cookieSecure: boolean;
  cookieDomain?: string;
};

export function parseAuthEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): AuthEnvironment {
  const result = authEnvSchema.safeParse(source);
  if (!result.success) {
    const invalidFields = [
      ...new Set(
        result.error.issues
          .map((issue) => issue.path[0])
          .filter((field): field is string => typeof field === "string"),
      ),
    ];
    throw new Error(`Invalid authentication environment: ${invalidFields.join(", ")}`);
  }
  const parsed = result.data;
  const cookieSecure =
    parsed.AUTH_COOKIE_SECURE === undefined
      ? source.NODE_ENV === "production"
      : parsed.AUTH_COOKIE_SECURE === "true";

  if (parsed.AUTH_COOKIE_SAME_SITE === "none" && !cookieSecure) {
    throw new Error("AUTH_COOKIE_SAME_SITE=none requires secure cookies");
  }
  if (source.NODE_ENV === "production" && !cookieSecure) {
    throw new Error("AUTH_COOKIE_SECURE must be true in production");
  }

  return {
    jwtAccessSecret: parsed.JWT_ACCESS_SECRET,
    jwtIssuer: parsed.JWT_ISSUER,
    jwtAudience: parsed.JWT_AUDIENCE,
    accessTokenTtl: parsed.ACCESS_TOKEN_TTL,
    refreshTokenTtl: parsed.REFRESH_TOKEN_TTL,
    cookieName: parsed.AUTH_COOKIE_NAME,
    cookieSameSite: parsed.AUTH_COOKIE_SAME_SITE,
    cookieSecure,
    ...(parsed.AUTH_COOKIE_DOMAIN
      ? { cookieDomain: parsed.AUTH_COOKIE_DOMAIN }
      : {}),
  };
}
