import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  BallotModel,
  MajorModel,
  ParticipationModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingEventModel,
  VotingHistoryModel,
  VotingSessionModel,
  type IMajor,
  type IVotingCode,
  type IVotingEvent,
  type IVotingSession,
} from "../models/index.js";
import { emitVotesUpdated } from "../realtime/socket.js";
import {
  assertVoterEligibleForSession,
  isMongoDuplicateError,
  normalizeEmail,
  validateBallotSelection,
} from "../services/election-rules.service.js";
import {
  completeEventAndPurgeCodes,
  isEventWithinWindow,
} from "../services/event-expiration.service.js";
import { getOrCreateSettings } from "../services/settings.service.js";
import {
  extractDuplicateKeyField,
  hashVotingCode,
  isValidVotingCodeFormat,
  runWithOptionalTransaction,
  verifyVotingCodeHash,
} from "../services/voting-code.service.js";
import { HttpError } from "../utils/http-error.js";

const ballotSchema = z
  .object({
    kingContestantId: z.string().trim().min(1),
    queenContestantId: z.string().trim().min(1),
    votingCode: z.string().trim().max(64).optional(),
  })
  .strict();

function requireOid(raw: unknown, label = "ID"): mongoose.Types.ObjectId {
  if (typeof raw !== "string" || !mongoose.isValidObjectId(raw)) {
    throw new HttpError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(raw);
}

function eventRoundKey(eventId: mongoose.Types.ObjectId, roundNumber: number): string {
  return `${eventId.toString()}:${roundNumber}`;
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
  const eventIds = [...new Set(sessions.map((s) => s.eventId))];
  const voterOid = new mongoose.Types.ObjectId(req.mongoUser!.id);
  const [events, myParticipations] = await Promise.all([
    eventIds.length > 0
      ? VotingEventModel.find({ _id: { $in: eventIds } }).lean<IVotingEvent[]>()
      : Promise.resolve([]),
    sessions.length > 0
      ? ParticipationModel.find(
          {
            voterId: voterOid,
            $or: [
              { sessionId: { $in: sessions.map((s) => s._id) } },
              { eventId: { $in: eventIds } },
            ],
          },
          { sessionId: 1, eventId: 1, roundNumber: 1 },
        ).lean()
      : Promise.resolve([]),
  ]);
  const eventMap = new Map(events.map((e) => [e._id.toString(), e]));
  for (const ev of events) {
    if (
      (ev.status === "DRAFT" || ev.status === "ACTIVE") &&
      ev.endDate &&
      new Date(ev.endDate).getTime() <= now.getTime()
    ) {
      await completeEventAndPurgeCodes(ev._id, {
        now,
        reason: "Automatically ended when End Date & Time passed",
      });
      eventMap.set(ev._id.toString(), { ...ev, status: "COMPLETED" });
    }
  }
  const activeSessions = sessions.filter((s) => {
    const ev = eventMap.get(s.eventId.toString());
    return ev ? isEventWithinWindow(ev, now) : false;
  });
  const submittedSessionIds = new Set(myParticipations.map((p) => p.sessionId.toString()));
  const submittedEventRounds = new Set(
    myParticipations
      .filter((p) => p.eventId)
      .map((p) => eventRoundKey(p.eventId!, p.roundNumber ?? 1)),
  );
  res.json({
    success: true,
    sessions: activeSessions.map((s) => {
      const roundNumber = s.roundNumber ?? 1;
      const submitted =
        submittedSessionIds.has(s._id.toString()) ||
        submittedEventRounds.has(eventRoundKey(s.eventId, roundNumber));
      return {
        id: s._id.toString(),
        eventId: s.eventId.toString(),
        eventName: eventMap.get(s.eventId.toString())?.name ?? "Event",
        name: s.name,
        electionMode: s.electionMode,
        sessionInputType: s.electionMode === "WHOLE" ? "MAJOR_SELECTION" : "CANDIDATE_LIST",
        deadlineAt: s.deadlineAt ? s.deadlineAt.toISOString() : null,
        submitted,
      };
    }),
  });
};

export const listVoterCandidates: RequestHandler = async (req, res) => {
  const sessionOid = requireOid(req.params.sessionId, "session ID");
  const session = await VotingSessionModel.findById(sessionOid).lean<IVotingSession | null>();
  if (!session) throw new HttpError(404, "Voting session not found");
  if (
    session.status !== "RUNNING" ||
    !session.deadlineAt ||
    session.deadlineAt.getTime() < Date.now()
  ) {
    throw new HttpError(409, "Voting session is not currently open");
  }
  assertVoterEligibleForSession(req.mongoUser!.role, session.electionMode);
  const voterMajorId = req.mongoUser!.majorId;
  if (session.electionMode === "BY_MAJOR" && !voterMajorId) {
    throw new HttpError(403, "Voter must be assigned to a major to vote in BY_MAJOR mode");
  }
  const filtered =
    session.electionMode === "BY_MAJOR"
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
  const roundNumber = session.roundNumber ?? 1;
  const voterOid = new mongoose.Types.ObjectId(req.mongoUser!.id);
  const [participation, codeUsage] = await Promise.all([
    ParticipationModel.exists({
      voterId: voterOid,
      $or: [
        { sessionId: sessionOid },
        { eventId: session.eventId, roundNumber },
      ],
    }),
    req.mongoUser!.role === "STUDENT"
      ? VotingCodeUsageModel.exists({
          userId: voterOid,
          eventId: session.eventId,
          roundNumber,
        })
      : Promise.resolve(null),
  ]);
  res.json({ success: true, submitted: Boolean(participation || codeUsage) });
};

export const submitBallot: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.sessionId)) throw new HttpError(400, "Invalid session ID");
  const parsed = ballotSchema.safeParse(req.body);
  if (!parsed.success) {
    const hasUnrecognized = parsed.error.issues.some((i) => i.code === "unrecognized_keys");
    throw new HttpError(
      400,
      hasUnrecognized
        ? "Unexpected fields in ballot submission payload"
        : "Both King and Queen candidates are required",
    );
  }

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

  const voter = req.mongoUser!;
  assertVoterEligibleForSession(voter.role, session.electionMode);

  const validated = validateBallotSelection({
    mode: session.electionMode,
    voterMajorId: voter.majorId,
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

  if (!voter.email) {
    throw new HttpError(403, "Voter account must have an email address to submit a ballot");
  }

  const isStudent = voter.role === "STUDENT";
  const rawVotingCode = parsed.data.votingCode?.trim() ?? "";
  if (isStudent && !rawVotingCode) {
    throw new HttpError(400, "Enter your assigned voting code to confirm your vote");
  }

  const voterOid = new mongoose.Types.ObjectId(voter.id);
  const voterEmailNormalized = normalizeEmail(voter.email);
  const eventOid = session.eventId;
  const roundNumber = session.roundNumber ?? 1;
  const acceptedAt = new Date();

  const parentEvent = await VotingEventModel.findById(eventOid).lean<IVotingEvent | null>();
  if (!parentEvent) {
    throw new HttpError(404, "Associated voting event not found");
  }
  if (parentEvent.endDate && new Date(parentEvent.endDate).getTime() <= acceptedAt.getTime()) {
    await completeEventAndPurgeCodes(parentEvent._id, {
      now: acceptedAt,
      reason: "Automatically ended when End Date & Time passed",
    });
    throw new HttpError(409, "This voting event has ended and no longer accepts ballots.");
  }
  if (parentEvent.status !== "ACTIVE") {
    throw new HttpError(409, "This voting event is not currently active.");
  }
  if (parentEvent.startDate && new Date(parentEvent.startDate).getTime() > acceptedAt.getTime()) {
    throw new HttpError(409, "This voting event has not started yet.");
  }

  const voterMajor =
    voter.majorId && mongoose.isValidObjectId(voter.majorId)
      ? await MajorModel.findById(voter.majorId).lean<IMajor | null>()
      : null;

  await runWithOptionalTransaction(async (dbSession) => {
    const withSession = <T extends { session: (s: typeof dbSession) => T }>(query: T): T =>
      dbSession ? query.session(dbSession) : query;

    // Re-check session status and deadline right before committing to prevent late ballots.
    const liveSession = await withSession(
      VotingSessionModel.findById(session._id, { status: 1, deadlineAt: 1 }),
    ).lean<Pick<IVotingSession, "_id" | "status" | "deadlineAt"> | null>();
    if (!liveSession || liveSession.status !== "RUNNING") {
      throw new HttpError(409, "Voting session is not accepting ballots");
    }
    if (!liveSession.deadlineAt || liveSession.deadlineAt.getTime() < Date.now()) {
      throw new HttpError(409, "Voting session deadline has passed");
    }

    let matchedCodeId: mongoose.Types.ObjectId | null = null;
    if (isStudent) {
      const assignedCode = await withSession(
        VotingCodeModel.findOne({ eventId: eventOid, userId: voterOid, status: "ACTIVE" }),
      ).lean<IVotingCode | null>();
      if (!assignedCode) {
        throw new HttpError(
          403,
          "No voting code has been assigned to your account for this event yet. Please contact the election administrator.",
        );
      }
      if (assignedCode.expiresAt && new Date(assignedCode.expiresAt).getTime() <= Date.now()) {
        throw new HttpError(409, "Your voting code for this event has expired.");
      }
      if (!isValidVotingCodeFormat(rawVotingCode)) {
        throw new HttpError(403, "Invalid voting code. Please check your code and try again.");
      }

      const candidateHash = hashVotingCode(rawVotingCode);
      const matchedCode = await withSession(
        VotingCodeModel.findOne({ codeHash: candidateHash, status: "ACTIVE" }),
      ).lean<IVotingCode | null>();
      if (!matchedCode || !verifyVotingCodeHash(candidateHash, matchedCode.codeHash)) {
        throw new HttpError(403, "Invalid voting code. Please check your code and try again.");
      }
      if (matchedCode.eventId && !matchedCode.eventId.equals(eventOid)) {
        throw new HttpError(403, "This voting code belongs to a different voting event.");
      }
      if (matchedCode.expiresAt && new Date(matchedCode.expiresAt).getTime() <= Date.now()) {
        throw new HttpError(409, "This voting code has expired.");
      }
      if (!matchedCode.userId.equals(voterOid)) {
        throw new HttpError(403, "This voting code does not belong to your account.");
      }

      const [existingCodeUsage, existingUserUsage] = await Promise.all([
        withSession(
          VotingCodeUsageModel.findOne({
            votingCodeId: matchedCode._id,
            eventId: eventOid,
            roundNumber,
          }),
        ).lean(),
        withSession(
          VotingCodeUsageModel.findOne({
            userId: voterOid,
            eventId: eventOid,
            roundNumber,
          }),
        ).lean(),
      ]);
      if (existingCodeUsage) {
        throw new HttpError(409, "This voting code has already been used for this voting event.");
      }
      if (existingUserUsage) {
        throw new HttpError(409, "You have already voted in this voting event.");
      }
      matchedCodeId = matchedCode._id;
    }

    const existingParticipation = await withSession(
      ParticipationModel.findOne({
        $or: [
          { sessionId: session._id, voterId: voterOid },
          { sessionId: session._id, voterEmailNormalized },
          { eventId: eventOid, roundNumber, voterId: voterOid },
          { eventId: eventOid, roundNumber, voterEmailNormalized },
        ],
      }),
    ).lean();
    if (existingParticipation) {
      throw new HttpError(409, "You have already cast a ballot for this voting event.");
    }

    let createdUsageId: mongoose.Types.ObjectId | null = null;
    let createdParticipationId: mongoose.Types.ObjectId | null;

    if (matchedCodeId) {
      const usagePayload = {
        votingCodeId: matchedCodeId,
        userId: voterOid,
        eventId: eventOid,
        roundNumber,
        sessionId: session._id,
        usedAt: acceptedAt,
      };
      try {
        const [usageDoc] = dbSession
          ? await VotingCodeUsageModel.create([usagePayload], { session: dbSession })
          : [await VotingCodeUsageModel.create(usagePayload)];
        createdUsageId = usageDoc?._id ?? null;
      } catch (error) {
        if (isMongoDuplicateError(error)) {
          const dupField = extractDuplicateKeyField(error);
          if (dupField?.includes("votingCodeId")) {
            throw new HttpError(
              409,
              "This voting code has already been used for this voting event.",
            );
          }
          throw new HttpError(409, "You have already voted in this voting event.");
        }
        throw error;
      }
    }

    const participationPayload = {
      sessionId: session._id,
      eventId: eventOid,
      roundNumber,
      voterId: voterOid,
      voterEmailNormalized,
      voterMajorId: voter.majorId ? new mongoose.Types.ObjectId(voter.majorId) : null,
      electionMode: session.electionMode,
      acceptedAt,
    };

    try {
      const [partDoc] = dbSession
        ? await ParticipationModel.create([participationPayload], { session: dbSession })
        : [await ParticipationModel.create(participationPayload)];
      createdParticipationId = partDoc?._id ?? null;
    } catch (error) {
      if (!dbSession && createdUsageId) {
        await VotingCodeUsageModel.findByIdAndDelete(createdUsageId).catch(() => undefined);
      }
      if (isMongoDuplicateError(error)) {
        throw new HttpError(409, "You have already cast a ballot for this voting event.");
      }
      throw error;
    }

    const ballotPayload = {
      sessionId: session._id,
      electionMode: session.electionMode,
      scopeMajorId: validated.scopeMajorId ? new mongoose.Types.ObjectId(validated.scopeMajorId) : null,
      kingContestantId: new mongoose.Types.ObjectId(validated.king.contestantId),
      queenContestantId: new mongoose.Types.ObjectId(validated.queen.contestantId),
      kingMajorId: new mongoose.Types.ObjectId(validated.king.majorId),
      queenMajorId: new mongoose.Types.ObjectId(validated.queen.majorId),
    };

    let createdBallotId: mongoose.Types.ObjectId | null = null;
    try {
      // Anonymous separated ballot (NO voterId, NO email, NO votingCodeId, NO timestamp)
      if (dbSession) {
        await BallotModel.create([ballotPayload], { session: dbSession });
      } else {
        const ballotDoc = await BallotModel.create(ballotPayload);
        createdBallotId = ballotDoc?._id ?? null;
      }
    } catch (error) {
      if (!dbSession) {
        if (createdParticipationId) {
          await ParticipationModel.findByIdAndDelete(createdParticipationId).catch(() => undefined);
        }
        if (createdUsageId) {
          await VotingCodeUsageModel.findByIdAndDelete(createdUsageId).catch(() => undefined);
        }
      }
      throw error;
    }

    const historyPayload = {
      sessionId: session._id,
      eventId: eventOid,
      roundNumber,
      electionMode: session.electionMode,
      voterId: voterOid,
      voterRole: voter.role === "STAFF" ? ("STAFF" as const) : ("STUDENT" as const),
      studentName: voter.name,
      rollNumber: voter.rollNumber ?? null,
      majorId: voter.majorId ? new mongoose.Types.ObjectId(voter.majorId) : null,
      majorCode: voterMajor?.code ?? voter.departmentName ?? null,
      majorName: voterMajor?.name ?? voter.departmentName ?? null,
      kingContestantId: new mongoose.Types.ObjectId(validated.king.contestantId),
      kingCandidateName: validated.king.name,
      kingBibNumber: validated.king.bibNumber,
      queenContestantId: new mongoose.Types.ObjectId(validated.queen.contestantId),
      queenCandidateName: validated.queen.name,
      queenBibNumber: validated.queen.bibNumber,
      votedAt: acceptedAt,
    };

    try {
      if (dbSession) {
        await VotingHistoryModel.create([historyPayload], { session: dbSession });
      } else {
        await VotingHistoryModel.create(historyPayload);
      }
    } catch (error) {
      if (!dbSession) {
        if (createdBallotId) {
          await BallotModel.findByIdAndDelete(createdBallotId).catch(() => undefined);
        }
        if (createdParticipationId) {
          await ParticipationModel.findByIdAndDelete(createdParticipationId).catch(() => undefined);
        }
        if (createdUsageId) {
          await VotingCodeUsageModel.findByIdAndDelete(createdUsageId).catch(() => undefined);
        }
      }
      if (isMongoDuplicateError(error)) {
        throw new HttpError(409, "You have already cast a ballot for this voting event.");
      }
      throw error;
    }
  });

  emitVotesUpdated(session._id.toString());
  res.status(201).json({ success: true, ballot: { acceptedAt: acceptedAt.toISOString() } });
};
