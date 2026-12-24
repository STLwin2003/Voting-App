import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import mongoose, { type ClientSession } from "mongoose";
import { parseAuthEnvironment } from "../config/env.js";

/**
 * Unambiguous 32-character alphabet (omits 0, O, 1, I to avoid transcription errors).
 * 12 characters = 32^12 = 2^60 (~1.15 quintillion) possible voting codes.
 */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const VOTING_CODE_RAW_LENGTH = 12;
const VOTING_CODE_GROUP_SIZE = 4;

export function normalizeVotingCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
}

export function isValidVotingCodeFormat(raw: string): boolean {
  const normalized = normalizeVotingCode(raw);
  if (normalized.length !== VOTING_CODE_RAW_LENGTH) return false;
  for (const ch of normalized) {
    if (!CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

export function formatVotingCode(normalized: string): string {
  const groups: string[] = [];
  for (let i = 0; i < normalized.length; i += VOTING_CODE_GROUP_SIZE) {
    groups.push(normalized.slice(i, i + VOTING_CODE_GROUP_SIZE));
  }
  return groups.join("-");
}

export function maskVotingCode(normalized: string): string {
  const suffix = normalized.slice(-VOTING_CODE_GROUP_SIZE);
  return `••••-••••-${suffix}`;
}

export function generatePlainVotingCode(): {
  raw: string;
  formatted: string;
  hint: string;
} {
  let raw = "";
  for (let i = 0; i < VOTING_CODE_RAW_LENGTH; i += 1) {
    raw += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return {
    raw,
    formatted: formatVotingCode(raw),
    hint: maskVotingCode(raw),
  };
}

export function resolveVotingCodeHmacSecret(
  envOverride?: { votingCodeSecret?: string; jwtAccessSecret?: string },
): string {
  if (envOverride?.votingCodeSecret) {
    return envOverride.votingCodeSecret;
  }
  if (envOverride?.jwtAccessSecret) {
    return createHmac("sha256", envOverride.jwtAccessSecret)
      .update("campus-crown:voting-code-hmac:v1")
      .digest("hex");
  }
  const cfg = parseAuthEnvironment();
  if (cfg.votingCodeSecret) {
    return cfg.votingCodeSecret;
  }
  return createHmac("sha256", cfg.jwtAccessSecret)
    .update("campus-crown:voting-code-hmac:v1")
    .digest("hex");
}

export function hashVotingCode(raw: string, secret?: string): string {
  const normalized = normalizeVotingCode(raw);
  const key = secret ?? resolveVotingCodeHmacSecret();
  return createHmac("sha256", key)
    .update(`voting-code:v1:${normalized}`)
    .digest("hex");
}

export function verifyVotingCodeHash(candidateHash: string, storedHash: string): boolean {
  const a = Buffer.from(candidateHash, "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function isUnsupportedTransactionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? error.code : undefined;
  const message = error instanceof Error ? error.message : "";
  return (
    code === 20 ||
    /Transaction numbers are only allowed on a replica set member or mongos/i.test(message) ||
    /Standalone servers do not support transactions/i.test(message)
  );
}

/**
 * Runs multi-document writes inside a real MongoDB transaction when connected to a
 * replica set (e.g. Atlas). Falls back cleanly to non-transactional execution when
 * running against a standalone server or in unit tests without an active connection;
 * callers still enforce unique DB indexes and compensating rollback on failure.
 */
export async function runWithOptionalTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>,
): Promise<T> {
  if (mongoose.connection.readyState !== 1) {
    return work(null);
  }
  let session: ClientSession | null = null;
  try {
    session = await mongoose.startSession();
  } catch {
    return work(null);
  }
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    if (isUnsupportedTransactionError(error)) {
      return work(null);
    }
    throw error;
  } finally {
    await session.endSession().catch(() => undefined);
  }
}

export function normalizeStudentNameForMatch(raw: string): string {
  return raw
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en-US");
}

export function extractDuplicateKeyField(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  if ("keyPattern" in error && error.keyPattern && typeof error.keyPattern === "object") {
    const keys = Object.keys(error.keyPattern as Record<string, unknown>);
    if (keys.length > 0) return keys.join(",");
  }
  if ("message" in error && typeof error.message === "string") {
    const match = /index:\s*([A-Za-z0-9_]+)\s+dup key/i.exec(error.message);
    if (match?.[1]) return match[1];
  }
  return null;
}
