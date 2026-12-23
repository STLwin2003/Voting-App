import type { AnalyticsExportFormat, AnalyticsReport } from "./analytics.types.js";

const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * RFC 4180 CSV field escaping with formula-injection protection for untrusted text.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "YES" : "NO";
  const safe = CSV_FORMULA_PREFIX.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

function buildCsv(headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(","));
  }
  // UTF-8 BOM improves spreadsheet compatibility with Unicode names
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function formatResultCsv(report: AnalyticsReport): string {
  const headers = [
    "Event Title",
    "Session ID",
    "Session Name",
    "Session Type",
    "Session Status",
    "Rank",
    "Bib Number",
    "Candidate Name",
    "Major",
    "Category",
    "Vote Count",
    "Vote Share (%)",
    "Result Status",
    "Confirmed Winner",
    "Tied",
    "Report State",
  ];
  const rows = report.candidates.map((row) => [
    row.eventName,
    row.sessionId,
    row.sessionName,
    row.sessionType,
    row.sessionStatus,
    row.rank ?? "",
    row.bibNumber,
    row.name,
    row.majorName,
    row.category,
    row.votes,
    row.voteShare !== null ? Number((row.voteShare * 100).toFixed(2)) : "",
    row.resultState,
    row.confirmedWinner,
    row.isTied,
    report.resultSummaryLabel,
  ]);
  return buildCsv(headers, rows);
}

export function formatSessionsCsv(report: AnalyticsReport): string {
  const headers = [
    "Event Title",
    "Session ID",
    "Session Name",
    "Session Type",
    "Status",
    "Duration (Seconds)",
    "Ballots Cast",
    "Distinct Participants",
    "Confirmed Winners",
    "Unresolved Ties",
    "Started At",
    "Completed At",
  ];
  const rows = report.sessions.map((session) => [
    session.eventName,
    session.id,
    session.name,
    session.type,
    session.status,
    session.durationSeconds,
    session.ballotsCast,
    session.distinctParticipants,
    session.confirmedWinners,
    session.unresolvedTies,
    session.startedAt ? session.startedAt.toISOString() : "",
    session.completedAt ? session.completedAt.toISOString() : "",
  ]);
  return buildCsv(headers, rows);
}

export function formatMajorsCsv(report: AnalyticsReport): string {
  const headers = [
    "Major",
    "Total Votes",
    "Candidate Count",
    "Confirmed Winners",
    "Distinct Participants",
    "Session Name",
    "Session Type",
  ];
  const rows = report.majorBreakdown.map((major) => [
    major.majorName,
    major.votes,
    major.candidateCount,
    major.confirmedWinners,
    major.participants ?? "",
    report.selectedSession?.name ?? "",
    report.selectedSession?.type ?? "",
  ]);
  return buildCsv(headers, rows);
}

export function formatEventsCsv(report: AnalyticsReport): string {
  const headers = [
    "Event ID",
    "Event Title",
    "Status",
    "Total Sessions",
    "Completed Sessions",
    "Running Sessions",
    "Created At",
  ];
  const rows = report.events.map((event) => [
    event.id,
    event.name,
    event.status,
    event.sessionCount,
    event.completedSessionCount,
    event.runningSessionCount,
    event.createdAt.toISOString(),
  ]);
  return buildCsv(headers, rows);
}

export function generateAnalyticsCsv(report: AnalyticsReport, format: AnalyticsExportFormat): {
  filename: string;
  content: string;
} {
  const dateStamp = report.generatedAt.slice(0, 10);
  if (format === "sessions") {
    return { filename: `campus-crown-sessions-${dateStamp}.csv`, content: formatSessionsCsv(report) };
  }
  if (format === "majors") {
    return { filename: `campus-crown-majors-${dateStamp}.csv`, content: formatMajorsCsv(report) };
  }
  if (format === "events") {
    return { filename: `campus-crown-events-${dateStamp}.csv`, content: formatEventsCsv(report) };
  }
  return { filename: `campus-crown-results-${dateStamp}.csv`, content: formatResultCsv(report) };
}
