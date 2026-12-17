import { config } from "../lib/config";
import type { AuthUser, MajorOption } from "../types/auth";

let accessToken: string | undefined;
let authenticatedUser: AuthUser | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAuthUser(value: unknown): value is AuthUser {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.majorId === "string" &&
    typeof value.rollNumber === "string" &&
    (value.role === "STUDENT" ||
      value.role === "ADMIN" ||
      value.role === "SUPER_ADMIN") &&
    (value.status === "ACTIVE" || value.status === "SUSPENDED")
  );
}

function isMajorOption(value: unknown): value is MajorOption {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.code === "string"
  );
}

async function readResponse(response: Response): Promise<unknown> {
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

export async function listActiveMajors(): Promise<MajorOption[]> {
  const response = await fetch(`${config.apiBaseUrl}/majors`, {
    credentials: "include",
  });
  const body = await readResponse(response);
  if (
    !isRecord(body) ||
    !Array.isArray(body.majors) ||
    !body.majors.every(isMajorOption)
  ) {
    throw new Error("Could not load majors");
  }
  return body.majors;
}

export async function registerStudent(input: {
  name: string;
  majorId: string;
  rollNumber: string;
  password: string;
}): Promise<AuthUser> {
  const response = await fetch(`${config.apiBaseUrl}/auth/register`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      major_id: input.majorId,
      roll_number: input.rollNumber,
      password: input.password,
    }),
  });
  const body = await readResponse(response);
  if (!isRecord(body) || !isAuthUser(body.user)) {
    throw new Error("Registration response was invalid");
  }
  return body.user;
}

export async function loginStudent(input: {
  rollNumber: string;
  password: string;
}): Promise<AuthUser> {
  const response = await fetch(`${config.apiBaseUrl}/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      roll_number: input.rollNumber,
      password: input.password,
    }),
  });
  const body = await readResponse(response);
  if (
    !isRecord(body) ||
    typeof body.accessToken !== "string" ||
    !isAuthUser(body.user)
  ) {
    throw new Error("Login response was invalid");
  }
  accessToken = body.accessToken;
  authenticatedUser = body.user;
  return body.user;
}

export function getAccessToken(): string | undefined {
  return accessToken;
}

export function clearAccessToken(): void {
  accessToken = undefined;
  authenticatedUser = undefined;
}

export function getAuthenticatedUser(): AuthUser | undefined {
  return authenticatedUser;
}
