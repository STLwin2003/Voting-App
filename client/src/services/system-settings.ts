import { config } from "../lib/config";
import { authorizedFetch, getAccessToken } from "./auth";

export interface SystemSettings {
  enforceOneVotePerEmail: boolean;
  votingSystemLocked: boolean;
  hideLiveVoteCounts: boolean;
  privacyBlurDefault: boolean;
  redAlertSoundEnabled?: boolean;
  redAlertVolume?: number;
  redAlertFinalTenOnly?: boolean;
  updatedBy: string | null;
  updatedAt: string;
  emailOtpEnabled: boolean;
  enforceOneVotePerEmailSupported: boolean;
}

async function request(init: RequestInit = {}): Promise<SystemSettings> {
  if (!getAccessToken()) throw new Error("Sign in as an administrator to continue");
  const response = await authorizedFetch(`${config.apiBaseUrl}/admin/settings`, {
    ...init,
    headers: {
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
  redAlertSoundEnabled?: boolean;
  redAlertVolume?: number;
  redAlertFinalTenOnly?: boolean;
}): Promise<SystemSettings> {
  return request({ method: "PATCH", body: JSON.stringify(patch) });
}
