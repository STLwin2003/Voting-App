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
  isStaffAllowedForMajorEvent,
  normalizeDepartmentKey,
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
    kingContestantId: z.string().trim().min(1).optional(),
    queenContestantId: z.string().trim().min(1).optional(),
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

function resolveStaffCandidatesForMajorEvent<
  T extends { majorId: mongoose.Types.ObjectId; majorCode: string; majorName: string },
>(candidates: T[], eventStaffDepartment: string | null | undefined): T[] {
  const uniqueMajorIds = new Set(candidates.map((c) => c.majorId.toString()));
  if (uniqueMajorIds.size <= 1) return candidates;
  const deptKey = normalizeDepartmentKey(eventStaffDepartment);
  if (!deptKey) return candidates;
  const matched = candidates.filter(
    (c) =>
      normalizeDepartmentKey(c.majorCode) === deptKey ||
      normalizeDepartmentKey(c.majorName) === deptKey,
  );
  return matched.length > 0 ? matched : candidates;
}

export const listVoterSessions: RequestHandler = async (req, res) => {
  const now = new Date();
  const voterOid = new mongoose.Types.ObjectId(req.mongoUser!.id);
  const [nonArchivedEvents, nonCancelledSessions, settings] = await Promise.all([
    VotingEventModel.find({ status: { $ne: "ARCHIVED" } })
      .sort({ updatedAt: -1, createdAt: -1 })
      .lean<IVotingEvent[]>(),
    VotingSessionModel.find({ status: { $ne: "CANCELLED" } })
      .sort({ updatedAt: -1, createdAt: -1 })
      .lean<IVotingSession[]>(),
    getOrCreateSettings(),
  ]);

  const eventMap = new Map(nonArchivedEvents.map((e) => [e._id.toString(), e]));
  const missingEventIds = [
    ...new Set(
      nonCancelledSessions
        .filter((s) => s.status === "RUNNING" && s.deadlineAt && s.deadlineAt.getTime() > now.getTime())
        .map((s) => s.eventId.toString())
        .filter((id) => !eventMap.has(id)),
    ),
  ];
  if (missingEventIds.length > 0) {
    const extraEvents = await VotingEventModel.find({
      _id: { $in: missingEventIds.map((id) => new mongoose.Types.ObjectId(id)) },
    }).lean<IVotingEvent[]>();
    for (const ev of extraEvents) {
      eventMap.set(ev._id.toString(), ev);
    }
  }

  for (const ev of [...eventMap.values()]) {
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

  const allEvents = [...eventMap.values()].filter((ev) => ev.status !== "ARCHIVED");
  const isEligibleForEvent = (ev: IVotingEvent) => {
    if (req.mongoUser!.role === "STAFF" && ev.electionMode === "BY_MAJOR") {
      return isStaffAllowedForMajorEvent(req.mongoUser!.departmentName, ev.staffDepartment);
    }
    return true;
  };

  const runningSessions = nonCancelledSessions.filter(
    (s) => s.status === "RUNNING" && s.deadlineAt && s.deadlineAt.getTime() > now.getTime(),
  );
  const activeSessions = runningSessions.filter((s) => {
    const ev = eventMap.get(s.eventId.toString());
    if (!ev || !isEventWithinWindow(ev, now)) return false;
    return isEligibleForEvent(ev);
  });

  const relevantSessionIds = nonCancelledSessions.map((s) => s._id);
  const relevantEventIds = allEvents.map((e) => e._id);
  const myParticipations =
    relevantSessionIds.length > 0 || relevantEventIds.length > 0
      ? await ParticipationModel.find(
          {
            voterId: voterOid,
            $or: [
              ...(relevantSessionIds.length > 0 ? [{ sessionId: { $in: relevantSessionIds } }] : []),
              ...(relevantEventIds.length > 0 ? [{ eventId: { $in: relevantEventIds } }] : []),
            ],
          },
          { sessionId: 1, eventId: 1, roundNumber: 1 },
        ).lean()
      : [];

  const submittedSessionIds = new Set(myParticipations.map((p) => p.sessionId.toString()));
  const submittedEventRounds = new Set(
    myParticipations
      .filter((p) => p.eventId)
      .map((p) => eventRoundKey(p.eventId!, p.roundNumber ?? 1)),
  );
  const isSubmitted = (ev: IVotingEvent, sess: IVotingSession | null) => {
    if (sess && submittedSessionIds.has(sess._id.toString())) return true;
    const roundNumber = sess?.roundNumber ?? ev.currentRound ?? 1;
    return submittedEventRounds.has(eventRoundKey(ev._id, roundNumber));
  };

  const sessionsByEvent = new Map<string, IVotingSession[]>();
  for (const s of nonCancelledSessions) {
    const key = s.eventId.toString();
    const list = sessionsByEvent.get(key) ?? [];
    list.push(s);
    sessionsByEvent.set(key, list);
  }

  const pickPrimarySessionForEvent = (ev: IVotingEvent): IVotingSession | null => {
    const list = sessionsByEvent.get(ev._id.toString()) ?? [];
    return (
      list.find((s) => s.status === "RUNNING" && s.deadlineAt && s.deadlineAt.getTime() > now.getTime()) ??
      list.find((s) => s.status === "PAUSED") ??
      list.find((s) => s.status === "READY") ??
      list.find((s) => s.status === "DRAFT") ??
      list[0] ??
      null
    );
  };

  const pickHubSummary = (mode: "BY_MAJOR" | "WHOLE") => {
    const toSummary = (ev: IVotingEvent, sess: IVotingSession | null) => {
      const eligible = isEligibleForEvent(ev);
      return {
        eventId: ev._id.toString(),
        eventName: ev.name,
        description: ev.description ?? null,
        electionMode: ev.electionMode,
        kingTitle: ev.electionMode === "BY_MAJOR" ? (ev.kingTitle ?? null) : null,
        queenTitle: ev.electionMode === "BY_MAJOR" ? (ev.queenTitle ?? null) : null,
        eventStatus: ev.status,
        sessionId: sess ? sess._id.toString() : null,
        sessionName: sess?.name ?? null,
        sessionStatus: sess?.status ?? null,
        staffDepartment: ev.electionMode === "BY_MAJOR" ? (ev.staffDepartment ?? null) : null,
        deadlineAt: sess?.deadlineAt ? sess.deadlineAt.toISOString() : null,
        eligible,
        submitted: isSubmitted(ev, sess),
      };
    };

    const eligibleRunning = activeSessions.find((s) => s.electionMode === mode);
    if (eligibleRunning) {
      const ev = eventMap.get(eligibleRunning.eventId.toString());
      if (ev) return toSummary(ev, eligibleRunning);
    }

    const anyRunning = runningSessions.find((s) => {
      const ev = eventMap.get(s.eventId.toString());
      return s.electionMode === mode && ev && isEventWithinWindow(ev, now);
    });
    if (anyRunning) {
      const ev = eventMap.get(anyRunning.eventId.toString());
      if (ev) return toSummary(ev, anyRunning);
    }

    const paused = nonCancelledSessions.find((s) => {
      const ev = eventMap.get(s.eventId.toString());
      return (
        s.electionMode === mode &&
        s.status === "PAUSED" &&
        ev &&
        ev.status !== "COMPLETED" &&
        ev.status !== "ARCHIVED"
      );
    });
    if (paused) {
      const ev = eventMap.get(paused.eventId.toString());
      if (ev) return toSummary(ev, paused);
    }

    const modeEvents = allEvents.filter((e) => e.electionMode === mode);
    const upcomingEvent = modeEvents.find((ev) => {
      if (ev.status !== "DRAFT" && ev.status !== "ACTIVE") return false;
      if (ev.endDate && new Date(ev.endDate).getTime() <= now.getTime()) return false;
      const primary = pickPrimarySessionForEvent(ev);
      return !primary || primary.status === "DRAFT" || primary.status === "READY";
    });
    if (upcomingEvent) {
      return toSummary(upcomingEvent, pickPrimarySessionForEvent(upcomingEvent));
    }

    const latestEvent = modeEvents[0];
    if (latestEvent) {
      return toSummary(latestEvent, pickPrimarySessionForEvent(latestEvent));
    }
    return null;
  };

  const hubEvents = (["BY_MAJOR", "WHOLE"] as const)
    .map((mode) => pickHubSummary(mode))
    .filter((item): item is NonNullable<typeof item> => item !== null);

  res.json({
    success: true,
    serverTime: now.toISOString(),
    alertConfig: {
      enabled: settings.redAlertSoundEnabled ?? true,
      volume: settings.redAlertVolume ?? 70,
      finalTenOnly: settings.redAlertFinalTenOnly ?? true,
    },
    events: hubEvents,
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
        kingTitle:
          s.electionMode === "BY_MAJOR"
            ? (eventMap.get(s.eventId.toString())?.kingTitle ?? null)
            : null,
        queenTitle:
          s.electionMode === "BY_MAJOR"
            ? (eventMap.get(s.eventId.toString())?.queenTitle ?? null)
            : null,
        sessionInputType: s.electionMode === "WHOLE" ? "MAJOR_SELECTION" : "CANDIDATE_LIST",
        staffDepartment:
          s.electionMode === "BY_MAJOR"
            ? (eventMap.get(s.eventId.toString())?.staffDepartment ?? null)
            : null,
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
  const parentEvent =
    req.mongoUser!.role === "STAFF" && session.electionMode === "BY_MAJOR"
      ? await VotingEventModel.findById(session.eventId).lean<IVotingEvent | null>()
      : null;
  assertVoterEligibleForSession(req.mongoUser!.role, session.electionMode, {
    staffDepartment: req.mongoUser!.departmentName,
    eventStaffDepartment: parentEvent?.staffDepartment ?? null,
  });
  const voterMajorId = req.mongoUser!.majorId;
  const isStaffMajorVote = req.mongoUser!.role === "STAFF" && session.electionMode === "BY_MAJOR";
  if (session.electionMode === "BY_MAJOR" && !isStaffMajorVote && !voterMajorId) {
    throw new HttpError(403, "Voter must be assigned to a major to vote in BY_MAJOR mode");
  }
  const filtered =
    session.electionMode === "BY_MAJOR"
      ? isStaffMajorVote
        ? resolveStaffCandidatesForMajorEvent(
            session.candidateSnapshots,
            parentEvent?.staffDepartment,
          )
        : session.candidateSnapshots.filter((c) => c.majorId.toString() === voterMajorId)
      : session.candidateSnapshots;
  const majorIds = [...new Set(filtered.map((c) => c.majorId))];
  const majors =
    majorIds.length > 0
      ? await MajorModel.find(
          { _id: { $in: majorIds } },
          { badgeStyle: 1 },
        ).lean<Array<Pick<IMajor, "_id" | "badgeStyle">>>()
      : [];
  const majorStyleMap = new Map(majors.map((m) => [m._id.toString(), m.badgeStyle]));
  res.json({
    success: true,
    candidates: filtered.map((c) => ({
      contestantId: c.contestantId.toString(),
      bibNumber: c.bibNumber,
      rollNumber: c.rollNumber ?? null,
      name: c.name,
      majorId: c.majorId.toString(),
      majorName: c.majorCode || c.majorName,
      majorBadgeStyle: majorStyleMap.get(c.majorId.toString()) ?? "green",
      category: c.category,
    })),
  });
};

export const getVoterParticipation: RequestHandler = async (req, res) => {
  const sessionOid = requireOid(req.params.sessionId, "session ID");
  const session = await VotingSessionModel.findById(sessionOid).lean<IVotingSession | null>();
  if (!session) throw new HttpError(404, "Voting session not found");
  const parentEvent =
    req.mongoUser!.role === "STAFF" && session.electionMode === "BY_MAJOR"
      ? await VotingEventModel.findById(session.eventId).lean<IVotingEvent | null>()
      : null;
  assertVoterEligibleForSession(req.mongoUser!.role, session.electionMode, {
    staffDepartment: req.mongoUser!.departmentName,
    eventStaffDepartment: parentEvent?.staffDepartment ?? null,
  });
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
  const eventOid = session.eventId;
  const parentEvent = await VotingEventModel.findById(eventOid).lean<IVotingEvent | null>();
  if (!parentEvent) {
    throw new HttpError(404, "Associated voting event not found");
  }
  assertVoterEligibleForSession(voter.role, session.electionMode, {
    staffDepartment: voter.departmentName,
    eventStaffDepartment: parentEvent.staffDepartment ?? null,
  });

  const isStaffMajorVote = voter.role === "STAFF" && session.electionMode === "BY_MAJOR";
  const ballotPool = isStaffMajorVote
    ? resolveStaffCandidatesForMajorEvent(
        session.candidateSnapshots,
        parentEvent.staffDepartment,
      )
    : session.candidateSnapshots;

  const customKingTitle =
    session.electionMode === "BY_MAJOR" ? (parentEvent.kingTitle?.trim() || "") : "";
  const customQueenTitle =
    session.electionMode === "BY_MAJOR" ? (parentEvent.queenTitle?.trim() || "") : "";
  const isSingleTitle =
    session.electionMode === "BY_MAJOR" &&
    Boolean(customKingTitle) !== Boolean(customQueenTitle);

  const validated = validateBallotSelection({
    mode: session.electionMode,
    voterMajorId: voter.majorId,
    allowStaffByDepartment: isStaffMajorVote,
    singleTitle: isSingleTitle,
    requireKing: !isSingleTitle,
    requireQueen: !isSingleTitle,
    kingContestantId: parsed.data.kingContestantId ?? null,
    queenContestantId: parsed.data.queenContestantId ?? null,
    candidates: ballotPool.map((c) => ({
      contestantId: c.contestantId.toString(),
      majorId: c.majorId.toString(),
      majorName: c.majorName,
      category: c.category,
      bibNumber: c.bibNumber,
      name: c.name,
    })),
  });

  const isStudent = voter.role === "STUDENT";
  if (isStudent && !voter.email) {
    throw new HttpError(403, "Voter account must have an email address to submit a ballot");
  }

  const rawVotingCode = parsed.data.votingCode?.trim() ?? "";
  if (isStudent && !rawVotingCode) {
    throw new HttpError(400, "Enter your assigned voting code to confirm your vote");
  }

  const voterOid = new mongoose.Types.ObjectId(voter.id);
  const voterEmailNormalized = voter.email
    ? normalizeEmail(voter.email)
    : `staff:${voter.id.toLowerCase()}`;
  const roundNumber = session.roundNumber ?? 1;
  const acceptedAt = new Date();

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
      kingContestantId: validated.king ? new mongoose.Types.ObjectId(validated.king.contestantId) : null,
      queenContestantId: validated.queen ? new mongoose.Types.ObjectId(validated.queen.contestantId) : null,
      kingMajorId: validated.king ? new mongoose.Types.ObjectId(validated.king.majorId) : null,
      queenMajorId: validated.queen ? new mongoose.Types.ObjectId(validated.queen.majorId) : null,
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
      kingContestantId: validated.king ? new mongoose.Types.ObjectId(validated.king.contestantId) : null,
      kingCandidateName: validated.king?.name ?? null,
      kingBibNumber: validated.king?.bibNumber ?? null,
      queenContestantId: validated.queen ? new mongoose.Types.ObjectId(validated.queen.contestantId) : null,
      queenCandidateName: validated.queen?.name ?? null,
      queenBibNumber: validated.queen?.bibNumber ?? null,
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
