import type { RequestHandler } from "express";
import { z } from "zod";
import { VotingHistoryModel, type IVotingHistory } from "../models/index.js";
import { extractYearFromRollNumber } from "../services/election-rules.service.js";
import { HttpError } from "../utils/http-error.js";

const querySchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
  voterRole: z.enum(["ALL", "STUDENT", "STAFF"]).optional().default("ALL"),
  year: z.string().trim().max(50).optional().default("ALL"),
  major: z.string().trim().max(255).optional().default("ALL"),
  electionMode: z.enum(["ALL", "BY_MAJOR", "WHOLE"]).optional().default("ALL"),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const listVotingHistory: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid voting history query parameters");
  }

  const { search, voterRole, year, major, electionMode, page, limit } = parsed.data;
  const conditions: Record<string, unknown>[] = [];
  if (search) {
    conditions.push({ studentName: new RegExp(escapeRegex(search), "i") });
  }
  if (voterRole !== "ALL") {
    conditions.push({ voterRole });
  }
  if (electionMode !== "ALL") {
    conditions.push({ electionMode });
  }
  if (major && major.toUpperCase() !== "ALL") {
    const majorRegex = new RegExp(`^\\s*${escapeRegex(major)}\\s*$`, "i");
    conditions.push({ $or: [{ majorCode: majorRegex }, { majorName: majorRegex }] });
  }
  if (year && year.toUpperCase() !== "ALL") {
    if (year.toUpperCase() === "UNKNOWN") {
      conditions.push({
        $or: [
          { rollNumber: null },
          { rollNumber: "" },
          { rollNumber: { $not: /^\s*[^.]+\./ } },
        ],
      });
    } else {
      conditions.push({
        rollNumber: new RegExp(`^\\s*${escapeRegex(year)}\\s*\\.`, "i"),
      });
    }
  }

  const filter: Record<string, unknown> =
    conditions.length === 0
      ? {}
      : conditions.length === 1
        ? conditions[0]!
        : { $and: conditions };

  const skip = (page - 1) * limit;
  const [records, total, optionDocs] = await Promise.all([
    VotingHistoryModel.find(filter)
      .sort({ votedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean<IVotingHistory[]>(),
    VotingHistoryModel.countDocuments(filter),
    VotingHistoryModel.find({}, { rollNumber: 1, majorCode: 1, majorName: 1 }).lean<
      Array<Pick<IVotingHistory, "rollNumber" | "majorCode" | "majorName">>
    >(),
  ]);

  const yearSet = new Set<string>();
  const majorSet = new Set<string>();
  let hasUnknownYear = false;
  for (const doc of optionDocs) {
    const yr = extractYearFromRollNumber(doc.rollNumber);
    if (yr) yearSet.add(yr);
    else hasUnknownYear = true;
    const majorLabel = doc.majorCode?.trim() || doc.majorName?.trim();
    if (majorLabel) majorSet.add(majorLabel);
  }

  const totalPages = Math.max(1, Math.ceil(total / limit));

  res.json({
    success: true,
    history: records.map((record) => ({
      id: record._id.toString(),
      voterId: record.voterId.toString(),
      voterRole: record.voterRole,
      studentName: record.studentName,
      rollNumber: record.rollNumber ?? null,
      majorId: record.majorId ? record.majorId.toString() : null,
      majorCode: record.majorCode ?? null,
      majorName: record.majorName ?? null,
      kingContestantId: record.kingContestantId ? record.kingContestantId.toString() : null,
      kingCandidateName: record.kingCandidateName ?? null,
      kingBibNumber: record.kingBibNumber ?? null,
      queenContestantId: record.queenContestantId ? record.queenContestantId.toString() : null,
      queenCandidateName: record.queenCandidateName ?? null,
      queenBibNumber: record.queenBibNumber ?? null,
      sessionId: record.sessionId.toString(),
      eventId: record.eventId.toString(),
      roundNumber: record.roundNumber,
      electionMode: record.electionMode,
      votedAt: record.votedAt.toISOString(),
    })),
    filters: {
      years: [...yearSet],
      hasUnknownYear,
      majors: [...majorSet].sort((a, b) => a.localeCompare(b)),
    },
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  });
};
