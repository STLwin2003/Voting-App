import {
  ActivityLogModel,
  BallotModel,
  MajorModel,
  ParticipationModel,
  ResultScopeModel,
  UserModel,
  VotingEventModel,
  VotingSessionModel,
  type IActivityLog,
  type IBallot,
  type IMajor,
  type IResultScope,
  type IVotingEvent,
  type IVotingSession,
} from "../models/index.js";
import type { AnalyticsReport } from "../utils/analytics.types.js";
import { rankCandidates } from "./election-rules.service.js";

export async function buildDashboardSnapshot(filters: {
  eventId?: string;
  sessionId?: string;
  category?: "KING" | "QUEEN";
}) {
  const [registeredStudents, events, sessions, majors, activity] = await Promise.all([
    UserModel.countDocuments({ role: { $in: ["STUDENT", "STAFF"] }, status: "ACTIVE" }),
    VotingEventModel.find().sort({ createdAt: -1 }).lean<IVotingEvent[]>(),
    VotingSessionModel.find(filters.eventId ? { eventId: filters.eventId } : {})
      .sort({ createdAt: -1 })
      .lean<IVotingSession[]>(),
    MajorModel.find().sort({ code: 1 }).lean<IMajor[]>(),
    ActivityLogModel.find().sort({ at: -1 }).limit(8).lean<IActivityLog[]>(),
  ]);

  const eventMap = new Map(events.map((e) => [e._id.toString(), e]));
  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));

  const activeSessionDoc =
    sessions.find((s) => s.status === "RUNNING") ??
    sessions.find((s) => s.status === "PAUSED") ??
    null;
  const selectedSessionDoc =
    (filters.sessionId ? sessions.find((s) => s._id.toString() === filters.sessionId) : null) ??
    activeSessionDoc ??
    sessions[0] ??
    null;

  const [ballots, participants, scopes] = selectedSessionDoc
    ? await Promise.all([
        BallotModel.find({ sessionId: selectedSessionDoc._id }).lean<IBallot[]>(),
        ParticipationModel.countDocuments({ sessionId: selectedSessionDoc._id }),
        ResultScopeModel.find({ sessionId: selectedSessionDoc._id }).lean<IResultScope[]>(),
      ])
    : [[], 0, []];

  const votesByCandidate = new Map<string, number>();
  const votesByMajorMap = new Map<string, number>();
  for (const m of majors) votesByMajorMap.set(m._id.toString(), 0);

  for (const b of ballots) {
    const kId = b.kingContestantId.toString();
    const qId = b.queenContestantId.toString();
    votesByCandidate.set(kId, (votesByCandidate.get(kId) ?? 0) + 1);
    votesByCandidate.set(qId, (votesByCandidate.get(qId) ?? 0) + 1);
    const km = b.kingMajorId.toString();
    const qm = b.queenMajorId.toString();
    votesByMajorMap.set(km, (votesByMajorMap.get(km) ?? 0) + 1);
    votesByMajorMap.set(qm, (votesByMajorMap.get(qm) ?? 0) + 1);
  }

  const winnerIds = new Set(
    scopes.flatMap((s) => (s.winner ? [s.winner.contestantId.toString()] : [])),
  );
  const tiedIds = new Set(
    scopes.flatMap((s) =>
      s.candidates.filter((c) => c.isTopTied && !s.winner).map((c) => c.contestantId.toString()),
    ),
  );

  const snaps = selectedSessionDoc?.candidateSnapshots ?? [];
  const filteredSnaps = filters.category ? snaps.filter((s) => s.category === filters.category) : snaps;

  const kings = rankCandidates(
    filteredSnaps
      .filter((s) => s.category === "KING")
      .map((s) => ({
        contestantId: s.contestantId.toString(),
        bibNumber: s.bibNumber,
        voteCount: votesByCandidate.get(s.contestantId.toString()) ?? 0,
      })),
  ).ranked;
  const queens = rankCandidates(
    filteredSnaps
      .filter((s) => s.category === "QUEEN")
      .map((s) => ({
        contestantId: s.contestantId.toString(),
        bibNumber: s.bibNumber,
        voteCount: votesByCandidate.get(s.contestantId.toString()) ?? 0,
      })),
  ).ranked;

  const rankMap = new Map<string, { rank: number | null; voteCount: number; isTopTied: boolean }>();
  for (const r of [...kings, ...queens]) {
    rankMap.set(r.contestantId, { rank: r.rank, voteCount: r.voteCount, isTopTied: r.isTopTied });
  }

  const leaderboard = filteredSnaps
    .map((s) => {
      const id = s.contestantId.toString();
      const r = rankMap.get(id) ?? { rank: null, voteCount: 0, isTopTied: false };
      const m = majorMap.get(s.majorId.toString());
      return {
        id,
        name: s.name,
        bibNumber: s.bibNumber,
        majorId: s.majorId.toString(),
        majorName: m?.code ?? s.majorCode ?? s.majorName,
        category: s.category,
        votes: r.voteCount,
        rank: r.rank,
        isTied: tiedIds.has(id) || r.isTopTied,
        confirmedWinner: winnerIds.has(id),
        resultState: winnerIds.has(id)
          ? "CONFIRMED"
          : selectedSessionDoc?.status === "COMPLETED"
            ? "READY"
            : "PROVISIONAL",
      };
    })
    .sort(
      (a, b) =>
        (a.rank ?? 9999) - (b.rank ?? 9999) ||
        b.votes - a.votes ||
        a.category.localeCompare(b.category),
    );

  const turnoutPercent =
    registeredStudents > 0 && selectedSessionDoc
      ? Number(((participants / registeredStudents) * 100).toFixed(1))
      : null;

  const toSessionSummary = (s: IVotingSession) => ({
    id: s._id.toString(),
    eventId: s.eventId.toString(),
    eventName: eventMap.get(s.eventId.toString())?.name ?? "Event",
    name: s.name,
    type: (s.electionMode === "BY_MAJOR" ? "ROUND_1" : "ROUND_2") as "ROUND_1" | "ROUND_2",
    electionMode: s.electionMode,
    status: s.status,
    durationSeconds: s.durationSeconds,
    deadlineAt: s.deadlineAt ? s.deadlineAt.toISOString() : null,
    remainingMs: s.remainingMs,
    startedAt: s.startedAt,
    completedAt: s.completedAt,
    createdAt: s.createdAt.toISOString(),
  });

  return {
    events: events.map((e) => ({ id: e._id.toString(), name: e.name, status: e.status, createdAt: e.createdAt })),
    rawSessions: sessions,
    sessions: sessions.map(toSessionSummary),
    selectedSessionDoc,
    selectedSession: selectedSessionDoc ? toSessionSummary(selectedSessionDoc) : null,
    activeSession: activeSessionDoc ? toSessionSummary(activeSessionDoc) : null,
    summary: {
      registeredStudents,
      ballotsCast: ballots.length,
      participants,
      turnoutPercent,
    },
    votesByMajor: majors.map((m) => ({
      majorId: m._id.toString(),
      majorName: m.code,
      votes: votesByMajorMap.get(m._id.toString()) ?? 0,
    })),
    leaderboard,
    scopes,
    recentActivity: activity.map((a) => ({
      kind: a.kind,
      sessionName: a.title,
      subtitle: a.subtitle,
      at: a.at.toISOString(),
    })),
  };
}

export async function buildAnalyticsReport(filters: {
  eventId?: string;
  sessionId?: string;
  category?: "KING" | "QUEEN";
  majorId?: string;
  resultState?: string;
}): Promise<AnalyticsReport> {
  const snap = await buildDashboardSnapshot({
    ...(filters.eventId ? { eventId: filters.eventId } : {}),
    ...(filters.sessionId ? { sessionId: filters.sessionId } : {}),
    ...(filters.category ? { category: filters.category } : {}),
  });
  const totalCategoryVotes = (cat: "KING" | "QUEEN") =>
    snap.leaderboard.filter((c) => c.category === cat).reduce((sum, c) => sum + c.votes, 0);
  const kingTotal = totalCategoryVotes("KING");
  const queenTotal = totalCategoryVotes("QUEEN");
  const confirmedCount = snap.scopes.filter((s) => s.status === "CONFIRMED").length;
  const tiedCount = snap.scopes.filter((s) => s.status === "TIED").length;
  const isFinalized = Boolean(
    snap.selectedSession?.status === "COMPLETED" && snap.scopes.length > 0 && tiedCount === 0,
  );

  const selectedSummary = snap.selectedSession
    ? {
        id: snap.selectedSession.id,
        eventId: snap.selectedSession.eventId,
        eventName: snap.selectedSession.eventName,
        name: snap.selectedSession.name,
        type: snap.selectedSession.type,
        status: snap.selectedSession.status,
        durationSeconds: snap.selectedSession.durationSeconds,
        createdAt: new Date(snap.selectedSession.createdAt),
        startedAt: snap.selectedSession.startedAt,
        completedAt: snap.selectedSession.completedAt,
        ballotsCast: snap.summary.ballotsCast,
        distinctParticipants: snap.summary.participants,
        confirmedWinners: confirmedCount,
        unresolvedTies: tiedCount,
      }
    : null;

  return {
    generatedAt: new Date().toISOString(),
    filters: {
      ...(filters.eventId ? { eventId: filters.eventId } : {}),
      ...(filters.sessionId ? { sessionId: filters.sessionId } : {}),
      ...(filters.category ? { category: filters.category } : {}),
    },
    isFinalized,
    resultSummaryLabel:
      snap.leaderboard.length === 0
        ? "EMPTY"
        : isFinalized
          ? "FINALIZED"
          : confirmedCount > 0
            ? "PARTIAL"
            : "PROVISIONAL",
    overview: {
      totalEvents: snap.events.length,
      activeEvents: snap.events.filter((e) => e.status === "ACTIVE").length,
      completedEvents: snap.events.filter((e) => e.status === "COMPLETED").length,
      draftEvents: snap.events.filter((e) => e.status === "DRAFT").length,
      registeredStudents: snap.summary.registeredStudents,
      totalSessions: snap.sessions.length,
      ballotsCast: snap.summary.ballotsCast,
      distinctParticipants: snap.summary.participants,
      eligibleVoters: null,
      turnoutPercentage: null,
      confirmedWinners: confirmedCount,
      unresolvedTies: tiedCount,
    },
    events: snap.events.map((e) => {
      const evSessions = snap.sessions.filter((s) => s.eventId === e.id);
      return {
        id: e.id,
        name: e.name,
        status: e.status,
        sessionCount: evSessions.length,
        completedSessionCount: evSessions.filter((s) => s.status === "COMPLETED").length,
        runningSessionCount: evSessions.filter((s) => s.status === "RUNNING").length,
        createdAt: e.createdAt,
      };
    }),
    sessions: snap.sessions.map((s) => ({
      id: s.id,
      eventId: s.eventId,
      eventName: s.eventName,
      name: s.name,
      type: s.type,
      status: s.status,
      durationSeconds: s.durationSeconds,
      createdAt: new Date(s.createdAt),
      startedAt: s.startedAt,
      completedAt: s.completedAt,
      ballotsCast: s.id === snap.selectedSession?.id ? snap.summary.ballotsCast : 0,
      distinctParticipants: s.id === snap.selectedSession?.id ? snap.summary.participants : 0,
      confirmedWinners: s.id === snap.selectedSession?.id ? confirmedCount : 0,
      unresolvedTies: s.id === snap.selectedSession?.id ? tiedCount : 0,
    })),
    selectedSession: selectedSummary,
    availableMajors: snap.votesByMajor.map((m) => ({ majorId: m.majorId, majorName: m.majorName })),
    majorBreakdown: snap.votesByMajor.map((m) => ({
      majorId: m.majorId,
      majorName: m.majorName,
      votes: m.votes,
      candidateCount: snap.leaderboard.filter((c) => c.majorId === m.majorId).length,
      confirmedWinners: snap.leaderboard.filter((c) => c.majorId === m.majorId && c.confirmedWinner).length,
      participants: null,
    })),
    candidates: snap.leaderboard
      .filter((c) => {
        if (filters.majorId && c.majorId !== filters.majorId) return false;
        if (filters.resultState && c.resultState !== filters.resultState) return false;
        return true;
      })
      .map((c) => {
        const denom = c.category === "KING" ? kingTotal : queenTotal;
        return {
          id: c.id,
          bibNumber: c.bibNumber,
          name: c.name,
          majorId: c.majorId,
          majorName: c.majorName,
          category: c.category,
          votes: c.votes,
          voteShare: denom > 0 ? c.votes / denom : null,
          rank: c.rank,
          resultState: c.resultState,
          confirmedWinner: c.confirmedWinner,
          isTied: c.isTied,
          sessionId: snap.selectedSession?.id ?? "",
          sessionName: snap.selectedSession?.name ?? "",
          sessionType: snap.selectedSession?.type ?? "ROUND_1",
          sessionStatus: snap.selectedSession?.status ?? "DRAFT",
          eventId: snap.selectedSession?.eventId ?? "",
          eventName: snap.selectedSession?.eventName ?? "",
        };
      }),
    votingActivity: {
      available: false,
      source: "UNAVAILABLE",
      note: "Anonymous ballots omit timestamps; participation timestamps are kept separate.",
      buckets: [],
    },
    limitations: [
      "Powered by MongoDB/Mongoose unified election collections.",
      "Voter identities are excluded from all analytics and exports.",
    ],
  };
}
