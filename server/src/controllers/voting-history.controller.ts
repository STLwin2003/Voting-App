import type { RequestHandler } from "express";
import { z } from "zod";
import { VotingHistoryModel, type IVotingHistory } from "../models/index.js";
import { HttpError } from "../utils/http-error.js";

const querySchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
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

  const { search, page, limit } = parsed.data;
  const filter: Record<string, unknown> = {};
  if (search) {
    filter.studentName = new RegExp(escapeRegex(search), "i");
  }

  const skip = (page - 1) * limit;
  const [records, total] = await Promise.all([
    VotingHistoryModel.find(filter)
      .sort({ votedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean<IVotingHistory[]>(),
    VotingHistoryModel.countDocuments(filter),
  ]);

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
      kingContestantId: record.kingContestantId.toString(),
      kingCandidateName: record.kingCandidateName,
      kingBibNumber: record.kingBibNumber,
      queenContestantId: record.queenContestantId.toString(),
      queenCandidateName: record.queenCandidateName,
      queenBibNumber: record.queenBibNumber,
      sessionId: record.sessionId.toString(),
      eventId: record.eventId.toString(),
      roundNumber: record.roundNumber,
      electionMode: record.electionMode,
      votedAt: record.votedAt.toISOString(),
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  });
};
