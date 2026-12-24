import { config } from "../lib/config";
import { authorizedFetch, getAccessToken } from "./auth";
import type {
  AnalyticsExportFormat,
  AnalyticsFilters,
  AnalyticsReport,
} from "../types/analytics";

function buildQuery(filters: AnalyticsFilters, extra?: Record<string, string>): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.eventId) query.set("event_id", filters.eventId);
  if (filters.sessionId) query.set("session_id", filters.sessionId);
  if (filters.type) query.set("type", filters.type);
  if (filters.majorId) query.set("major_id", filters.majorId);
  if (filters.category) query.set("category", filters.category);
  if (filters.resultState) query.set("result_state", filters.resultState);
  if (extra) {
    for (const [key, value] of Object.entries(extra)) query.set(key, value);
  }
  return query;
}

function requireAuth(): void {
  if (!getAccessToken()) throw new Error("Sign in with an administrator account to continue");
}

function filenameFromHeader(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = /filename="([^"]+)"/i.exec(header);
  return match?.[1] ?? fallback;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function getAnalyticsOverview(filters: AnalyticsFilters = {}): Promise<AnalyticsReport> {
  requireAuth();
  const query = buildQuery(filters).toString();
  const response = await authorizedFetch(
    `${config.apiBaseUrl}/admin/analytics/overview${query ? `?${query}` : ""}`,
  );
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Could not load analytics report";
    throw new Error(message);
  }
  if (
    !body ||
    typeof body !== "object" ||
    (body as { success?: unknown }).success !== true ||
    !(body as { report?: unknown }).report
  ) {
    throw new Error("The server returned an invalid analytics response");
  }
  return (body as { report: AnalyticsReport }).report;
}

export async function downloadAnalyticsCsv(
  filters: AnalyticsFilters,
  format: AnalyticsExportFormat,
): Promise<string> {
  requireAuth();
  const query = buildQuery(filters, { format }).toString();
  const response = await authorizedFetch(`${config.apiBaseUrl}/admin/exports/results.csv?${query}`);
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const message =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Could not generate CSV export";
    throw new Error(message);
  }
  const blob = await response.blob();
  const filename = filenameFromHeader(
    response.headers.get("Content-Disposition"),
    `campus-crown-${format}.csv`,
  );
  triggerDownload(blob, filename);
  return filename;
}

export async function downloadAnalyticsPdf(filters: AnalyticsFilters): Promise<string> {
  requireAuth();
  const query = buildQuery(filters).toString();
  const response = await authorizedFetch(
    `${config.apiBaseUrl}/admin/exports/results.pdf${query ? `?${query}` : ""}`,
  );
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const message =
      body && typeof body === "object" && "message" in body && typeof body.message === "string"
        ? body.message
        : "Could not generate PDF report";
    throw new Error(message);
  }
  const blob = await response.blob();
  const filename = filenameFromHeader(
    response.headers.get("Content-Disposition"),
    "campus-crown-results.pdf",
  );
  triggerDownload(blob, filename);
  return filename;
}
