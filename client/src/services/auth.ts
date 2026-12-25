import { config } from "../lib/config";
import type { AuthUser, MajorOption } from "../types/auth";

let accessToken: string | undefined;
let authenticatedUser: AuthUser | undefined;
let sessionRestored = false;
let sessionRestorePromise: Promise<AuthUser | undefined> | undefined;
let tokenRefreshPromise: Promise<string | undefined> | undefined;
const authListeners = new Set<(token: string | undefined, user: AuthUser | undefined) => void>();

function notifyAuthListeners(): void {
  for (const listener of authListeners) {
    listener(accessToken, authenticatedUser);
  }
}

export function subscribeAuthChange(
  listener: (token: string | undefined, user: AuthUser | undefined) => void,
): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAuthUser(value: unknown): value is AuthUser {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    (value.email === undefined || value.email === null || typeof value.email === "string") &&
    (typeof value.majorId === "string" || value.majorId === null) &&
    (typeof value.rollNumber === "string" || value.rollNumber === null) &&
    (value.departmentName === undefined ||
      typeof value.departmentName === "string" ||
      value.departmentName === null) &&
    (value.position === undefined ||
      typeof value.position === "string" ||
      value.position === null) &&
    (value.role === "STUDENT" ||
      value.role === "STAFF" ||
      value.role === "ADMIN" ||
      value.role === "SUPER_ADMIN") &&
    (value.adminPermission === undefined ||
      value.adminPermission === null ||
      value.adminPermission === "READ" ||
      value.adminPermission === "READ_WRITE") &&
    (value.status === "ACTIVE" || value.status === "PENDING" || value.status === "SUSPENDED")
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

export interface LoginTeacherOption {
  id: string;
  name: string;
  departmentName: string;
}

function isLoginTeacherOption(value: unknown): value is LoginTeacherOption {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.departmentName === "string"
  );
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
  email: string;
  name: string;
  majorId: string;
  rollNumber: string;
  password: string;
}): Promise<{ user: AuthUser }> {
  const response = await fetch(`${config.apiBaseUrl}/auth/register`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      name: input.name,
      major_id: input.majorId,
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
    throw new Error("Registration response was invalid");
  }
  accessToken = body.accessToken;
  authenticatedUser = body.user;
  sessionRestored = true;
  notifyAuthListeners();
  return {
    user: body.user,
  };
}

export async function loginStudent(input: {
  email: string;
  password: string;
}): Promise<AuthUser> {
  const response = await fetch(`${config.apiBaseUrl}/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email,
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
  sessionRestored = true;
  notifyAuthListeners();
  return body.user;
}

export async function listLoginTeachers(): Promise<LoginTeacherOption[]> {
  const response = await fetch(`${config.apiBaseUrl}/auth/teachers`, {
    credentials: "include",
  });
  const body = await readResponse(response);
  if (
    !isRecord(body) ||
    !Array.isArray(body.teachers) ||
    !body.teachers.every(isLoginTeacherOption)
  ) {
    throw new Error("Could not load faculty list");
  }
  return body.teachers;
}

export async function loginTeacher(input: {
  department: string;
  name: string;
}): Promise<AuthUser> {
  const response = await fetch(`${config.apiBaseUrl}/auth/teacher/login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      department: input.department,
      name: input.name,
    }),
  });
  const body = await readResponse(response);
  if (
    !isRecord(body) ||
    typeof body.accessToken !== "string" ||
    !isAuthUser(body.user)
  ) {
    throw new Error("Teacher login response was invalid");
  }
  accessToken = body.accessToken;
  authenticatedUser = body.user;
  sessionRestored = true;
  notifyAuthListeners();
  return body.user;
}

export async function loginAdmin(input: {
  name: string;
  password: string;
  rememberMe: boolean;
}): Promise<AuthUser> {
  const response = await fetch(`${config.apiBaseUrl}/auth/admin/login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: input.name,
      password: input.password,
      rememberMe: input.rememberMe,
    }),
  });
  const body = await readResponse(response);
  if (
    !isRecord(body) ||
    typeof body.accessToken !== "string" ||
    !isAuthUser(body.user)
  ) {
    throw new Error("Admin login response was invalid");
  }
  accessToken = body.accessToken;
  authenticatedUser = body.user;
  sessionRestored = true;
  notifyAuthListeners();
  return body.user;
}

export function refreshAccessToken(): Promise<string | undefined> {
  if (tokenRefreshPromise) return tokenRefreshPromise;
  tokenRefreshPromise = fetch(`${config.apiBaseUrl}/auth/refresh`, {
    method: "POST",
    credentials: "include",
  })
    .then(async (response) => {
      if (!response.ok) {
        clearAccessToken();
        return undefined;
      }
      const body: unknown = await response.json().catch(() => undefined);
      if (
        !isRecord(body) ||
        typeof body.accessToken !== "string" ||
        !isAuthUser(body.user)
      ) {
        clearAccessToken();
        return undefined;
      }
      accessToken = body.accessToken;
      authenticatedUser = body.user;
      sessionRestored = true;
      notifyAuthListeners();
      return body.accessToken;
    })
    .catch(() => {
      clearAccessToken();
      return undefined;
    })
    .finally(() => {
      tokenRefreshPromise = undefined;
    });
  return tokenRefreshPromise;
}

export async function authorizedFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  let token = accessToken;
  if (!token) {
    token = await refreshAccessToken();
  }
  const makeHeaders = (bearer: string | undefined): Headers => {
    const headers = new Headers(init.headers);
    if (bearer) {
      headers.set("Authorization", `Bearer ${bearer}`);
    }
    return headers;
  };

  let response = await fetch(input, {
    ...init,
    credentials: "include",
    headers: makeHeaders(token),
  });

  if (response.status === 401) {
    const freshToken = await refreshAccessToken();
    if (freshToken) {
      response = await fetch(input, {
        ...init,
        credentials: "include",
        headers: makeHeaders(freshToken),
      });
    }
  }

  return response;
}

export function restoreAuthSession(): Promise<AuthUser | undefined> {
  if (sessionRestored) return Promise.resolve(authenticatedUser);
  if (sessionRestorePromise) return sessionRestorePromise;
  sessionRestorePromise = refreshAccessToken()
    .then(() => authenticatedUser)
    .finally(() => {
      sessionRestored = true;
      sessionRestorePromise = undefined;
    });
  return sessionRestorePromise;
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch(`${config.apiBaseUrl}/auth/logout`, {
      method: "POST",
      credentials: "include",
    });
  } catch {
    // Still clear client-side state even if network request fails
  } finally {
    clearAccessToken();
    sessionRestored = true;
  }
}

export async function forgotPassword(email: string): Promise<string> {
  const response = await fetch(`${config.apiBaseUrl}/auth/forgot-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const body = await readResponse(response);
  return isRecord(body) && typeof body.message === "string"
    ? body.message
    : "Verification code requested.";
}

export async function verifyOtp(input: {
  email: string;
  code: string;
  purpose: "PASSWORD_RESET";
}): Promise<{ resetToken?: string }> {
  const response = await fetch(`${config.apiBaseUrl}/auth/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await readResponse(response);
  if (!isRecord(body)) throw new Error("Invalid verification response");
  return {
    ...(typeof body.resetToken === "string" ? { resetToken: body.resetToken } : {}),
  };
}

export async function resetPassword(input: {
  resetToken: string;
  newPassword: string;
}): Promise<string> {
  const response = await fetch(`${config.apiBaseUrl}/auth/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await readResponse(response);
  return isRecord(body) && typeof body.message === "string"
    ? body.message
    : "Password updated.";
}

export function getAccessToken(): string | undefined {
  return accessToken;
}

export function clearAccessToken(): void {
  accessToken = undefined;
  authenticatedUser = undefined;
  notifyAuthListeners();
}

export function getAuthenticatedUser(): AuthUser | undefined {
  return authenticatedUser;
}

export function updateAuthenticatedUser(user: AuthUser): void {
  if (authenticatedUser?.id === user.id) {
    authenticatedUser = user;
  }
}

export function canAdminWrite(user: AuthUser | undefined): boolean {
  if (!user) return false;
  if (user.role === "SUPER_ADMIN") return true;
  return user.role === "ADMIN" && user.adminPermission === "READ_WRITE";
}
