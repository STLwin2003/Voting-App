import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type {
  ContestantCategory,
  ContestantImportPreview,
  ContestantPage,
  ContestantRecord,
} from "../types/contestants";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPreviewRow(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.rowNumber === "number" &&
    typeof value.bibNumber === "string" &&
    typeof value.name === "string" &&
    typeof value.major === "string" &&
    typeof value.category === "string" &&
    typeof value.valid === "boolean" &&
    typeof value.duplicate === "boolean" &&
    Array.isArray(value.errors) &&
    value.errors.every((entry) => typeof entry === "string")
  );
}

function isContestant(value: unknown): value is ContestantRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.bibNumber === "string" &&
    typeof value.name === "string" &&
    typeof value.majorId === "string" &&
    typeof value.majorName === "string" &&
    (value.category === "KING" || value.category === "QUEEN") &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in with an administrator account to continue");
  const response = await fetch(`${config.apiBaseUrl}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message =
      isRecord(body) && typeof body.message === "string"
        ? body.message
        : "The request could not be completed";
    throw new Error(message);
  }
  return body;
}

function parsePreview(value: unknown): ContestantImportPreview {
  if (
    !isRecord(value) ||
    typeof value.totalRows !== "number" ||
    typeof value.validRows !== "number" ||
    typeof value.invalidRows !== "number" ||
    typeof value.duplicateRows !== "number" ||
    !Array.isArray(value.rows) ||
    !value.rows.every(isPreviewRow) ||
    !Array.isArray(value.normalizedRecords) ||
    !value.normalizedRecords.every(
      (record) =>
        isRecord(record) &&
        typeof record.bibNumber === "string" &&
        typeof record.name === "string" &&
        typeof record.majorId === "string" &&
        (record.category === "KING" || record.category === "QUEEN"),
    ) ||
    (value.batchId !== undefined && typeof value.batchId !== "string")
  ) {
    throw new Error("The server returned an invalid import preview");
  }
  return {
    totalRows: value.totalRows,
    validRows: value.validRows,
    invalidRows: value.invalidRows,
    duplicateRows: value.duplicateRows,
    rows: value.rows,
    normalizedRecords: value.normalizedRecords,
    ...(typeof value.batchId === "string" ? { batchId: value.batchId } : {}),
  };
}

export async function previewContestantCsv(file: File): Promise<ContestantImportPreview> {
  const form = new FormData();
  form.append("file", file);
  const body = await request("/contestants/import/preview", { method: "POST", body: form });
  if (!isRecord(body) || !isRecord(body.preview)) {
    throw new Error("The server returned an invalid import preview");
  }
  return parsePreview(body.preview);
}

export async function confirmContestantImport(batchId: string): Promise<number> {
  const body = await request("/contestants/import/confirm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ batchId }),
  });
  if (!isRecord(body) || typeof body.importedCount !== "number") {
    throw new Error("The server returned an invalid import result");
  }
  return body.importedCount;
}

export async function listContestants(input: {
  page: number;
  pageSize: number;
  search: string;
  category: "all" | ContestantCategory;
}): Promise<ContestantPage> {
  const query = new URLSearchParams({
    page: String(input.page),
    page_size: String(input.pageSize),
    search: input.search,
    category: input.category,
  });
  const body = await request(`/contestants?${query.toString()}`);
  if (
    !isRecord(body) ||
    !Array.isArray(body.contestants) ||
    !body.contestants.every(isContestant) ||
    !isRecord(body.pagination) ||
    typeof body.pagination.page !== "number" ||
    typeof body.pagination.pageSize !== "number" ||
    typeof body.pagination.total !== "number" ||
    typeof body.pagination.totalPages !== "number"
  ) {
    throw new Error("The server returned an invalid contestant list");
  }
  return {
    contestants: body.contestants,
    pagination: {
      page: body.pagination.page,
      pageSize: body.pagination.pageSize,
      total: body.pagination.total,
      totalPages: body.pagination.totalPages,
    },
  };
}
