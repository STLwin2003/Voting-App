import { config } from "../lib/config";
import { authorizedFetch, getAccessToken } from "./auth";

export type VotingCodeEmailStatus = "PENDING" | "SENT" | "FAILED";
export type ResendVotingCodeReason = "resend_sent" | "retry_failed" | "individual";

export interface VotingCodeRow {
  userId: string;
  name: string;
  email: string | null;
  rollNumber: string | null;
  majorCode: string;
  majorName: string;
  accountStatus: "ACTIVE" | "PENDING" | "SUSPENDED";
  hasCode: boolean;
  codeHint: string | null;
  codeStatus: "ACTIVE" | "REVOKED" | null;
  emailStatus: VotingCodeEmailStatus | null;
  emailLastError: string | null;
  emailSentAt: string | null;
  emailAttemptedAt: string | null;
  generationVersion: number;
  generatedAt: string | null;
  usedEventsCount: number;
}

export interface VotingCodeEventSummary {
  id: string;
  name: string;
  status: "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";
  startDate: string | null;
  endDate: string | null;
  canGenerateOtp: boolean;
}

export interface VotingCodeStats {
  totalStudents: number;
  activeStudents: number;
  withCodes: number;
  withoutCodes: number;
  usedInAnyEvent: number;
  remainingCodes: number;
  emailsSent: number;
  emailsFailed: number;
}

export interface GeneratedVotingCode {
  userId: string;
  eventId?: string;
  name: string;
  rollNumber: string | null;
  email: string | null;
  majorCode: string;
  code: string;
  codeHint: string;
  generationVersion: number;
  generatedAt: string;
  emailStatus?: VotingCodeEmailStatus;
  emailLastError?: string | null;
  emailSentAt?: string | null;
  emailAttemptedAt?: string | null;
}

async function readJson(response: Response, fallback: string): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : fallback;
    throw new Error(message);
  }
  return (body ?? {}) as Record<string, unknown>;
}

function escapeCsvCell(value: string | null | undefined): string {
  const raw = value ?? "";
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}

export async function listVotingCodes(filters: {
  eventId?: string;
  search?: string;
  assigned?: "ALL" | "ASSIGNED" | "MISSING";
  emailStatus?: "ALL" | VotingCodeEmailStatus;
} = {}): Promise<{
  event: VotingCodeEventSummary | null;
  votingCodes: VotingCodeRow[];
  stats: VotingCodeStats;
}> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const params = new URLSearchParams();
  if (filters.eventId?.trim()) params.set("eventId", filters.eventId.trim());
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.assigned && filters.assigned !== "ALL") params.set("assigned", filters.assigned);
  if (filters.emailStatus && filters.emailStatus !== "ALL") {
    params.set("emailStatus", filters.emailStatus);
  }
  const query = params.toString();
  const res = await authorizedFetch(
    `${config.apiBaseUrl}/admin/voting-codes${query ? `?${query}` : ""}`,
  );
  const body = await readJson(res, "Could not load voting code status");
  return {
    event: (body.event as VotingCodeEventSummary | null | undefined) ?? null,
    votingCodes: (body.votingCodes ?? []) as VotingCodeRow[],
    stats: body.stats as VotingCodeStats,
  };
}

export type VotingCodeGenerateMode =
  | "missing"
  | "regenerate_all"
  | "regenerate_failed"
  | "regenerate_pending";

export async function generateVotingCodes(
  eventId: string,
  mode: VotingCodeGenerateMode = "missing",
): Promise<{
  eventId: string;
  mode: VotingCodeGenerateMode;
  generatedCount: number;
  skippedAlreadyAssigned: number;
  suspendedSkipped: number;
  generatedCodes: GeneratedVotingCode[];
}> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/voting-codes/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ eventId, mode }),
  });
  const body = await readJson(res, "Could not generate voting codes");
  return {
    eventId: String(body.eventId ?? eventId),
    mode: (body.mode as VotingCodeGenerateMode) ?? mode,
    generatedCount: Number(body.generatedCount ?? 0),
    skippedAlreadyAssigned: Number(body.skippedAlreadyAssigned ?? 0),
    suspendedSkipped: Number(body.suspendedSkipped ?? 0),
    generatedCodes: (body.generatedCodes ?? []) as GeneratedVotingCode[],
  };
}

export async function regenerateStudentVotingCode(
  eventId: string,
  userId: string,
): Promise<GeneratedVotingCode> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const res = await authorizedFetch(
    `${config.apiBaseUrl}/admin/voting-codes/${encodeURIComponent(userId)}/regenerate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId }),
    },
  );
  const body = await readJson(res, "Could not regenerate voting code");
  return body.generatedCode as GeneratedVotingCode;
}

export const VOTING_CODE_EMAIL_BATCH_SIZE = 10;

export interface VotingCodeEmailResult {
  userId: string;
  email: string;
  status: "sent" | "failed";
  error?: string;
}

export async function sendVotingCodesBatch(
  eventId: string,
  codes: GeneratedVotingCode[],
  meta?: { batchNumber?: number; totalBatches?: number },
): Promise<{
  total: number;
  sentCount: number;
  failedCount: number;
  results: VotingCodeEmailResult[];
}> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const recipients = codes
    .filter((entry): entry is GeneratedVotingCode & { email: string } => Boolean(entry.email?.trim()))
    .map((entry) => ({
      userId: entry.userId,
      email: entry.email.trim(),
      name: entry.name,
      rollNumber: entry.rollNumber,
      majorCode: entry.majorCode,
      code: entry.code,
    }));

  if (recipients.length === 0) {
    return { total: 0, sentCount: 0, failedCount: 0, results: [] };
  }
  if (recipients.length > VOTING_CODE_EMAIL_BATCH_SIZE) {
    throw new Error(`Send at most ${VOTING_CODE_EMAIL_BATCH_SIZE} voting codes per batch`);
  }

  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/voting-codes/send-emails`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eventId,
      recipients,
      ...(meta?.batchNumber ? { batchNumber: meta.batchNumber } : {}),
      ...(meta?.totalBatches ? { totalBatches: meta.totalBatches } : {}),
    }),
  });
  const body = await readJson(res, "Could not send voting code emails");
  return {
    total: Number(body.total ?? recipients.length),
    sentCount: Number(body.sentCount ?? 0),
    failedCount: Number(body.failedCount ?? 0),
    results: (body.results ?? []) as VotingCodeEmailResult[],
  };
}

export interface ResendVotingCodeEmailResult {
  userId: string;
  email: string | null;
  status: "sent" | "failed";
  regenerated: boolean;
  error?: string;
}

export async function resendVotingCodesBatch(
  eventId: string,
  userIds: string[],
  meta?: {
    reason?: ResendVotingCodeReason;
    batchNumber?: number;
    totalBatches?: number;
  },
): Promise<{
  total: number;
  regeneratedCount: number;
  sentCount: number;
  failedCount: number;
  results: ResendVotingCodeEmailResult[];
  generatedCodes: GeneratedVotingCode[];
}> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  if (userIds.length === 0) {
    return { total: 0, regeneratedCount: 0, sentCount: 0, failedCount: 0, results: [], generatedCodes: [] };
  }
  if (userIds.length > VOTING_CODE_EMAIL_BATCH_SIZE) {
    throw new Error(`Resend at most ${VOTING_CODE_EMAIL_BATCH_SIZE} voting codes per batch`);
  }

  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/voting-codes/resend-emails`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      eventId,
      userIds,
      ...(meta?.reason ? { reason: meta.reason } : {}),
      ...(meta?.batchNumber ? { batchNumber: meta.batchNumber } : {}),
      ...(meta?.totalBatches ? { totalBatches: meta.totalBatches } : {}),
    }),
  });
  const body = await readJson(res, "Could not resend voting code emails");
  return {
    total: Number(body.total ?? userIds.length),
    regeneratedCount: Number(body.regeneratedCount ?? 0),
    sentCount: Number(body.sentCount ?? 0),
    failedCount: Number(body.failedCount ?? 0),
    results: (body.results ?? []) as ResendVotingCodeEmailResult[],
    generatedCodes: (body.generatedCodes ?? []) as GeneratedVotingCode[],
  };
}

export function buildGeneratedCodesCsv(codes: GeneratedVotingCode[]): string {
  const header = ["No", "Roll", "Name", "Code"]
    .map(escapeCsvCell)
    .join(",");
  const rows = codes.map((row, index) =>
    [
      String(index + 1),
      row.rollNumber ?? "",
      row.name,
      row.code,
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  // UTF-8 BOM ensures Excel opens Unicode/Myanmar names cleanly.
  return `\uFEFF${[header, ...rows].join("\r\n")}\r\n`;
}

const ROMAN_YEAR_ORDER = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

export function extractYearFromRollNumber(rollNumber: string | null | undefined): string | null {
  if (typeof rollNumber !== "string") return null;
  const trimmed = rollNumber.trim().toUpperCase();
  const dotIndex = trimmed.indexOf(".");
  if (dotIndex <= 0) return null;
  const prefix = trimmed.slice(0, dotIndex).trim();
  return prefix.length > 0 ? prefix : null;
}

export function compareYearLabels(a: string, b: string): number {
  const ai = ROMAN_YEAR_ORDER.indexOf(a);
  const bi = ROMAN_YEAR_ORDER.indexOf(b);
  if (ai !== -1 && bi !== -1) return ai - bi;
  if (ai !== -1) return -1;
  if (bi !== -1) return 1;
  return a.localeCompare(b);
}

function sanitizeFilenameSegment(value: string): string {
  return value.trim().replace(/[^A-Za-z0-9()-]+/g, "-").replace(/^-+|-+$/g, "");
}

export function downloadGeneratedCodesCsv(
  codes: GeneratedVotingCode[],
  filterMeta?: { year?: string; major?: string },
): void {
  const csv = buildGeneratedCodesCsv(codes);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const suffixParts: string[] = [];
  if (filterMeta?.year && filterMeta.year !== "ALL") {
    const seg = sanitizeFilenameSegment(filterMeta.year);
    if (seg) suffixParts.push(seg);
  }
  if (filterMeta?.major && filterMeta.major !== "ALL") {
    const seg = sanitizeFilenameSegment(filterMeta.major === "—" ? "unassigned" : filterMeta.major);
    if (seg) suffixParts.push(seg);
  }
  const suffix = suffixParts.length > 0 ? `-${suffixParts.join("-")}` : "";
  link.download = `voting-codes${suffix}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
