import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type { StudentPage, StudentProfile } from "../types/students";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStudent(value: unknown): value is StudentProfile {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.rollNumber === "string" && typeof value.majorId === "string" &&
    typeof value.majorName === "string" && (value.status === "ACTIVE" || value.status === "SUSPENDED") &&
    typeof value.createdAt === "string";
}

async function request(path: string): Promise<Record<string, unknown>> {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in with an administrator account to continue");
  const response = await fetch(`${config.apiBaseUrl}/admin/students${path}`, {
    credentials: "include", headers: { Authorization: `Bearer ${token}` },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(isRecord(body) && typeof body.message === "string"
    ? body.message : "The student directory request failed");
  if (!isRecord(body)) throw new Error("Invalid student directory response");
  return body;
}

export async function listStudents(input: { page: number; search: string; majorId: string }): Promise<StudentPage> {
  const query = new URLSearchParams({ page: String(input.page), page_size: "10", search: input.search });
  if (input.majorId) query.set("major_id", input.majorId);
  const body = await request(`?${query}`);
  if (!Array.isArray(body.students) || !body.students.every(isStudent) || !isRecord(body.pagination) ||
    typeof body.pagination.page !== "number" || typeof body.pagination.pageSize !== "number" ||
    typeof body.pagination.total !== "number" || typeof body.pagination.totalPages !== "number") {
    throw new Error("Invalid student list response");
  }
  return { students: body.students, pagination: body.pagination as StudentPage["pagination"] };
}

export async function getStudent(id: string): Promise<StudentProfile> {
  const body = await request(`/${encodeURIComponent(id)}`);
  if (!isStudent(body.student)) throw new Error("Invalid student profile response");
  return body.student;
}
