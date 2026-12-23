import { config } from "../lib/config";
import { getAccessToken } from "./auth";

export interface SystemSettings {
  enforceOneVotePerEmail: boolean;
  votingSystemLocked: boolean;
  hideLiveVoteCounts: boolean;
  privacyBlurDefault: boolean;
  updatedBy: string | null;
  updatedAt: string;
  emailOtpEnabled: boolean;
  enforceOneVotePerEmailSupported: boolean;
}

async function request(init: RequestInit = {}): Promise<SystemSettings> {
  const token = getAccessToken();
  if (!token) throw new Error("Sign in as an administrator to continue");
  const response = await fetch(`${config.apiBaseUrl}/admin/settings`, {
    ...init,
    credentials: "include",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok || typeof body !== "object" || body === null || !("settings" in body)) {
    const message =
      typeof body === "object" && body !== null && "message" in body && typeof body.message === "string"
        ? body.message
        : "System settings request failed";
    throw new Error(message);
  }
  return body.settings as SystemSettings;
}

export function getSystemSettings(): Promise<SystemSettings> {
  return request();
}

export function updateSystemSettings(patch: {
  enforceOneVotePerEmail?: boolean;
  votingSystemLocked?: boolean;
  hideLiveVoteCounts?: boolean;
  privacyBlurDefault?: boolean;
}): Promise<SystemSettings> {
  return request({ method: "PATCH", body: JSON.stringify(patch) });
}
