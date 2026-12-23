import type { RequestHandler } from "express";
import { buildAnalyticsReport } from "../services/analytics.service.js";
import { generateAnalyticsCsv } from "../utils/analytics.csv.js";
import { generateAnalyticsPdf, PdfUnicodeUnsupportedError } from "../utils/analytics.pdf.js";
import type { AnalyticsExportFormat } from "../utils/analytics.types.js";
import { HttpError } from "../utils/http-error.js";

function extractAnalyticsFilters(query: Record<string, unknown>): {
  eventId?: string;
  sessionId?: string;
  category?: "KING" | "QUEEN";
  majorId?: string;
  resultState?: string;
} {
  return {
    ...(typeof query.event_id === "string" && query.event_id ? { eventId: query.event_id } : {}),
    ...(typeof query.session_id === "string" && query.session_id ? { sessionId: query.session_id } : {}),
    ...(query.category === "KING" || query.category === "QUEEN" ? { category: query.category } : {}),
    ...(typeof query.major_id === "string" && query.major_id ? { majorId: query.major_id } : {}),
    ...(typeof query.result_state === "string" && query.result_state ? { resultState: query.result_state } : {}),
  };
}

export const getAnalyticsOverview: RequestHandler = async (req, res) => {
  const report = await buildAnalyticsReport(extractAnalyticsFilters(req.query));
  res.json({ success: true, report });
};

export const exportResultsCsv: RequestHandler = async (req, res) => {
  const rawFormat =
    typeof req.query.format === "string"
      ? req.query.format
      : typeof req.query.report === "string"
        ? req.query.report
        : "results";
  const format: AnalyticsExportFormat =
    rawFormat === "sessions" || rawFormat === "majors" || rawFormat === "events"
      ? rawFormat
      : "results";
  const report = await buildAnalyticsReport(extractAnalyticsFilters(req.query));
  const { filename, content } = generateAnalyticsCsv(report, format);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(content);
};

export const exportResultsPdf: RequestHandler = async (req, res) => {
  const report = await buildAnalyticsReport(extractAnalyticsFilters(req.query));
  try {
    const { filename, buffer } = generateAnalyticsPdf(report);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    if (error instanceof PdfUnicodeUnsupportedError) throw new HttpError(422, error.message);
    throw error;
  }
};
