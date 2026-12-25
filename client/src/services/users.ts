import { config } from "../lib/config";
import type { AdminPermission, UserRole } from "../types/auth";
import { authorizedFetch, getAccessToken } from "./auth";

export interface AdminUserRow {
  id: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  rollNumber: string | null;
  majorId: string | null;
  majorName: string;
  majorCode: string;
  departmentName: string | null;
  position: string | null;
  role: UserRole;
  adminPermission: AdminPermission | null;
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  s1Voted: boolean | null;
  s2Voted: boolean | null;
  hasVotingCode?: boolean | null;
  votingCodeHint?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export async function usersApi(
  path: string,
  init: RequestInit = {},
): Promise<Record<string, unknown>> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/users${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const msg =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "User request failed";
    throw new Error(msg);
  }
  return body as Record<string, unknown>;
}

export async function listAdminUsers(filters: {
  search?: string;
  role?: UserRole | "ALL";
  roles?: UserRole[];
  adminPermission?: AdminPermission | "ALL";
  year?: string;
  status?: "ALL" | "ACTIVE" | "PENDING" | "SUSPENDED";
  voted?: "ALL" | "VOTED" | "NOT_VOTED";
} = {}): Promise<AdminUserRow[]> {
  const params = new URLSearchParams();
  if (filters.search?.trim()) params.set("search", filters.search.trim());
  if (filters.roles && filters.roles.length > 0) {
    params.set("role", filters.roles.join(","));
  } else if (filters.role && filters.role !== "ALL") {
    params.set("role", filters.role);
  }
  if (filters.adminPermission && filters.adminPermission !== "ALL") {
    params.set("adminPermission", filters.adminPermission);
  }
  if (filters.year && filters.year !== "ALL") {
    params.set("year", filters.year);
  }
  if (filters.status && filters.status !== "ALL") params.set("status", filters.status);
  if (filters.voted && filters.voted !== "ALL") params.set("voted", filters.voted);
  const query = params.toString();
  const body = await usersApi(query ? `?${query}` : "");
  return (body.users ?? []) as AdminUserRow[];
}

export async function getAdminUser(id: string): Promise<AdminUserRow> {
  const body = await usersApi(`/${encodeURIComponent(id)}`);
  return body.user as AdminUserRow;
}

export async function createAdminUser(payload: Record<string, unknown>): Promise<AdminUserRow> {
  const body = await usersApi("", { method: "POST", body: JSON.stringify(payload) });
  return body.user as AdminUserRow;
}

export async function updateAdminUser(
  id: string,
  payload: Record<string, unknown>,
): Promise<AdminUserRow> {
  const body = await usersApi(`/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
  return body.user as AdminUserRow;
}

export async function resetAdminUserPassword(id: string, password: string): Promise<void> {
  await usersApi(`/${encodeURIComponent(id)}/reset-password`, {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export async function deleteAdminUser(id: string): Promise<void> {
  await usersApi(`/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export interface TeacherPreviewRow {
  rowNumber: number;
  name: string;
  departmentName: string;
  valid: boolean;
  duplicate: boolean;
  errors: string[];
}

export interface TeacherCsvPreview {
  batchId: string;
  filename: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  duplicateRows: number;
  rows: TeacherPreviewRow[];
}

export async function previewTeacherCsv(file: File): Promise<TeacherCsvPreview> {
  if (!getAccessToken()) throw new Error("Sign in to continue");
  const form = new FormData();
  form.append("file", file);
  const res = await authorizedFetch(`${config.apiBaseUrl}/admin/users/teachers/import/preview`, {
    method: "POST",
    body: form,
  });
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const msg =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Could not preview teacher CSV";
    throw new Error(msg);
  }
  return (body as { preview: TeacherCsvPreview }).preview;
}

export async function confirmTeacherCsv(
  batchId: string,
): Promise<{ importedCount: number; skippedCount: number }> {
  const body = await usersApi("/teachers/import/confirm", {
    method: "POST",
    body: JSON.stringify({ batchId }),
  });
  return {
    importedCount: Number(body.importedCount ?? 0),
    skippedCount: Number(body.skippedCount ?? 0),
  };
}
