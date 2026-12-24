import { config } from "../lib/config";
import { authorizedFetch, getAccessToken } from "./auth";

export interface StudentRosterRow {
  id: string;
  rollNumber: string;
  name: string;
  email: string | null;
  majorId: string;
  majorCode: string;
  majorName: string;
  yearLabel: string | null;
  status: "ACTIVE" | "DISABLED";
  sourceFilename: string | null;
  isRegistered: boolean;
  registeredUserId: string | null;
  registeredAt: string | null;
  createdAt: string;
}

export interface StudentRosterStats {
  total: number;
  active: number;
  disabled: number;
  registered: number;
  unregistered: number;
}

export interface StudentRosterPreviewRow {
  rowNumber: number;
  rollNumber: string;
  name: string;
  email: string;
  major: string;
  majorSource: "COLUMN" | "ROLL_NUMBER" | "MISSING";
  yearLabel: string;
  valid: boolean;
  duplicate: boolean;
  errors: string[];
}

export interface StudentRosterCsvPreview {
  batchId: string;
  filename: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: StudentRosterPreviewRow[];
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

export async function listStudentRoster(filters: {
  search?: string;
  majorId?: string;
  registered?: "ALL" | "REGISTERED" | "UNREGISTERED";
  status?: "ALL" | "ACTIVE" | "DISABLED";
} = {}): Promise<{ students: StudentRosterRow[]; stats: StudentRosterStats }> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.majorId && filters.majorId !== "ALL") params.set("majorId", filters.majorId);
  if (filters.registered && filters.registered !== "ALL") params.set("registered", filters.registered);
  if (filters.status && filters.status !== "ALL") params.set("status", filters.status);
  const query = params.toString();
  const res = await authorizedFetch(
    `${config.apiBaseUrl}/admin/student-roster${query ? `?${query}` : ""}`,
  );
  const body = await readJson(res, "Could not load imported student roster");
  return {
    students: (body.students ?? []) as StudentRosterRow[],
    stats: body.stats as StudentRosterStats,
  };
}

export async function previewStudentRosterCsv(file: File): Promise<StudentRosterCsvPreview> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const form = new FormData();
  form.append("file", file);
  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/student-roster/import/preview`, {
    method: "POST",
    body: form,
  });
  const body = await readJson(res, "Could not preview student CSV");
  return body.preview as StudentRosterCsvPreview;
}

export async function confirmStudentRosterCsv(
  batchId: string,
): Promise<{ importedCount: number; skippedDuplicates: number; filename: string }> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/student-roster/import/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ batchId }),
  });
  const body = await readJson(res, "Could not import student records");
  return {
    importedCount: Number(body.importedCount ?? 0),
    skippedDuplicates: Number(body.skippedDuplicates ?? 0),
    filename: String(body.filename ?? "students.csv"),
  };
}

export async function updateStudentRosterStatus(
  id: string,
  status: "ACTIVE" | "DISABLED",
): Promise<void> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const res = await authorizedFetch(
    `${config.apiBaseUrl}/admin/student-roster/${encodeURIComponent(id)}/status`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    },
  );
  await readJson(res, "Could not update student roster status");
}

export async function deleteStudentRosterRecord(id: string): Promise<void> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const res = await authorizedFetch(
    `${config.apiBaseUrl}/admin/student-roster/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  await readJson(res, "Could not delete student roster record");
}

export function downloadStudentRosterTemplate(): void {
  const sample = [
    "Roll No.,Name,Major,Email,Year",
    "IV.CEIT-1,Aung Kyaw Min,CEIT,aungkyaw@university.edu,IV",
    "V.EC-12,Su Myat Noe,EC,,V",
  ].join("\r\n");
  const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "student-roster-template.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
