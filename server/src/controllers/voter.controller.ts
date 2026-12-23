import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  BallotModel,
  ParticipationModel,
  VotingEventModel,
  VotingSessionModel,
  type IVotingEvent,
  type IVotingSession,
} from "../models/index.js";
import {
  assertVoterEligibleForSession,
  isMongoDuplicateError,
  normalizeEmail,
  validateBallotSelection,
} from "../services/election-rules.service.js";
import { getOrCreateSettings } from "../services/settings.service.js";
import { HttpError } from "../utils/http-error.js";

const ballotSchema = z
  .object({
    kingContestantId: z.string().trim().min(1),
    queenContestantId: z.string().trim().min(1),
  })
  .strict();

function requireOid(raw: unknown, label = "ID"): mongoose.Types.ObjectId {
  if (typeof raw !== "string" || !mongoose.isValidObjectId(raw)) {
    throw new HttpError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(raw);
}

export const listVoterSessions: RequestHandler = async (req, res) => {
  const now = new Date();
  const filter: Record<string, unknown> = {
    status: "RUNNING",
    deadlineAt: { $gt: now },
  };
  if (req.mongoUser!.role === "STAFF") {
    filter.electionMode = "WHOLE";
  }
  const sessions = await VotingSessionModel.find(filter).lean<IVotingSession[]>();
  const events = await VotingEventModel.find({
    _id: { $in: sessions.map((s) => s.eventId) },
  }).lean<IVotingEvent[]>();
  const eventMap = new Map(events.map((e) => [e._id.toString(), e]));
  res.json({
    success: true,
    sessions: sessions.map((s) => ({
      id: s._id.toString(),
      eventId: s.eventId.toString(),
      eventName: eventMap.get(s.eventId.toString())?.name ?? "Event",
      name: s.name,
      electionMode: s.electionMode,
      sessionInputType: eventMap.get(s.eventId.toString())?.sessionInputType ?? "MANUAL_NUMBER",
      deadlineAt: s.deadlineAt ? s.deadlineAt.toISOString() : null,
    })),
  });
};

export const listVoterCandidates: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.sessionId)) throw new HttpError(400, "Invalid session ID");
  const session = await VotingSessionModel.findById(req.params.sessionId).lean<IVotingSession | null>();
  if (!session) throw new HttpError(404, "Voting session not found");
  assertVoterEligibleForSession(req.mongoUser!.role, session.electionMode);
  const voterMajorId = req.mongoUser!.majorId;
  const filtered =
    session.electionMode === "BY_MAJOR" && voterMajorId
      ? session.candidateSnapshots.filter((c) => c.majorId.toString() === voterMajorId)
      : session.candidateSnapshots;
  res.json({
    success: true,
    candidates: filtered.map((c) => ({
      contestantId: c.contestantId.toString(),
      bibNumber: c.bibNumber,
      rollNumber: c.rollNumber ?? null,
      name: c.name,
      majorId: c.majorId.toString(),
      majorName: c.majorCode || c.majorName,
      category: c.category,
    })),
  });
};

export const getVoterParticipation: RequestHandler = async (req, res) => {
  const sessionOid = requireOid(req.params.sessionId, "session ID");
  const session = await VotingSessionModel.findById(sessionOid).lean<IVotingSession | null>();
  if (!session) throw new HttpError(404, "Voting session not found");
  assertVoterEligibleForSession(req.mongoUser!.role, session.electionMode);
  const exists = await ParticipationModel.exists({
    sessionId: sessionOid,
    voterId: new mongoose.Types.ObjectId(req.mongoUser!.id),
  });
  res.json({ success: true, submitted: Boolean(exists) });
};

export const submitBallot: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.sessionId)) throw new HttpError(400, "Invalid session ID");
  const parsed = ballotSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Both King and Queen candidates are required");

  const settings = await getOrCreateSettings();
  if (settings.votingSystemLocked) {
    throw new HttpError(423, "Voting is currently locked by a Super Admin");
  }

  const session = await VotingSessionModel.findById(req.params.sessionId).lean<IVotingSession | null>();
  if (!session || session.status !== "RUNNING") {
    throw new HttpError(409, "Voting session is not accepting ballots");
  }
  if (!session.deadlineAt || session.deadlineAt.getTime() < Date.now()) {
    throw new HttpError(409, "Voting session deadline has passed");
  }

  assertVoterEligibleForSession(req.mongoUser!.role, session.electionMode);

  const validated = validateBallotSelection({
    mode: session.electionMode,
    voterMajorId: req.mongoUser!.majorId,
    kingContestantId: parsed.data.kingContestantId,
    queenContestantId: parsed.data.queenContestantId,
    candidates: session.candidateSnapshots.map((c) => ({
      contestantId: c.contestantId.toString(),
      majorId: c.majorId.toString(),
      majorName: c.majorName,
      category: c.category,
      bibNumber: c.bibNumber,
      name: c.name,
    })),
  });

  if (!req.mongoUser!.email) {
    throw new HttpError(403, "Voter account must have an email address to submit a ballot");
  }

  const acceptedAt = new Date();
  let participationId: mongoose.Types.ObjectId;
  try {
    const part = await ParticipationModel.create({
      sessionId: session._id,
      voterId: new mongoose.Types.ObjectId(req.mongoUser!.id),
      voterEmailNormalized: normalizeEmail(req.mongoUser!.email),
      voterMajorId: req.mongoUser!.majorId ? new mongoose.Types.ObjectId(req.mongoUser!.majorId) : null,
      electionMode: session.electionMode,
      acceptedAt,
    });
    participationId = part._id;
  } catch (error) {
    if (isMongoDuplicateError(error)) {
      throw new HttpError(409, "You have already cast a ballot for this session");
    }
    throw error;
  }

  try {
    // Anonymous separated ballot (NO voterId, NO email, NO timestamp!)
    await BallotModel.create({
      sessionId: session._id,
      electionMode: session.electionMode,
      scopeMajorId: validated.scopeMajorId ? new mongoose.Types.ObjectId(validated.scopeMajorId) : null,
      kingContestantId: new mongoose.Types.ObjectId(validated.king.contestantId),
      queenContestantId: new mongoose.Types.ObjectId(validated.queen.contestantId),
      kingMajorId: new mongoose.Types.ObjectId(validated.king.majorId),
      queenMajorId: new mongoose.Types.ObjectId(validated.queen.majorId),
    });
  } catch (error) {
    // Compensating rollback so participation never locks a voter out without a stored ballot
    await ParticipationModel.findByIdAndDelete(participationId);
    throw error;
  }

  res.status(201).json({ success: true, ballot: { acceptedAt: acceptedAt.toISOString() } });
};
