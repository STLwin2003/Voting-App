import { config } from "../lib/config";
import { getAccessToken } from "./auth";
import type {
  MajorBadgeStyle,
  MajorCandidateInput,
  ManagedMajor,
  MajorPage,
  MajorStatusFilter,
} from "../types/major-management";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isCandidateSummary(value: unknown): boolean {
  return (
    value === null ||
    (isRecord(value) &&
      typeof value.id === "string" &&
      typeof value.name === "string" &&
      typeof value.bibNumber === "string")
  );
}

function isMajor(value: unknown): value is ManagedMajor {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.code === "string" &&
    typeof value.isActive === "boolean" &&
    (value.badgeStyle === undefined ||
      value.badgeStyle === "gold" ||
      value.badgeStyle === "navy" ||
      value.badgeStyle === "emerald") &&
    (value.registeredVoters === undefined || typeof value.registeredVoters === "number") &&
    (value.kingCandidate === undefined || isCandidateSummary(value.kingCandidate)) &&
    (value.queenCandidate === undefined || isCandidateSummary(value.queenCandidate)) &&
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
      ...(init.body ? { "Content-Type": "application/json" } : {}),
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
  if (!isRecord(body)) throw new Error("The server returned an invalid response");
  return body;
}

export async function listManagedMajors(input: {
  page: number;
  pageSize: number;
  search: string;
  status: MajorStatusFilter;
}): Promise<MajorPage> {
  const query = new URLSearchParams({
    page: String(input.page),
    page_size: String(input.pageSize),
    search: input.search,
    status: input.status,
  });
  const body = await request(`/majors/manage?${query.toString()}`);
  if (
    !isRecord(body) ||
    !Array.isArray(body.majors) ||
    !body.majors.every(isMajor) ||
    !isRecord(body.pagination) ||
    typeof body.pagination.page !== "number" ||
    typeof body.pagination.pageSize !== "number" ||
    typeof body.pagination.total !== "number" ||
    typeof body.pagination.totalPages !== "number"
  ) {
    throw new Error("The server returned an invalid major list");
  }
  return {
    majors: body.majors,
    pagination: {
      page: body.pagination.page,
      pageSize: body.pagination.pageSize,
      total: body.pagination.total,
      totalPages: body.pagination.totalPages,
    },
  };
}

async function readMajorResponse(bodyPromise: Promise<unknown>): Promise<ManagedMajor> {
  const body = await bodyPromise;
  if (!isRecord(body) || !isMajor(body.major)) {
    throw new Error("The server returned an invalid major");
  }
  return body.major;
}

export function createMajor(input: {
  name: string;
  code: string;
  badgeStyle?: MajorBadgeStyle;
  kingCandidate?: MajorCandidateInput | null;
  queenCandidate?: MajorCandidateInput | null;
}): Promise<ManagedMajor> {
  return readMajorResponse(
    request("/majors", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  );
}

export function updateMajor(
  id: string,
  input: {
    name?: string;
    code?: string;
    badgeStyle?: MajorBadgeStyle;
    kingCandidate?: MajorCandidateInput | null;
    queenCandidate?: MajorCandidateInput | null;
  },
): Promise<ManagedMajor> {
  return readMajorResponse(
    request(`/majors/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  );
}

export function setMajorActive(id: string, isActive: boolean): Promise<ManagedMajor> {
  return readMajorResponse(
    request(`/majors/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: isActive }),
    }),
  );
}

export async function deleteMajor(id: string): Promise<void> {
  await request(`/majors/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
