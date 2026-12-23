import { extname } from "node:path";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import multer, { MulterError } from "multer";
import { z } from "zod";
import {
  ActivityLogModel,
  BallotModel,
  ContestantModel,
  ElectionControlModel,
  MajorModel,
  ParticipationModel,
  ResultScopeModel,
  TieOverrideAuditModel,
  VotingEventModel,
  VotingSessionModel,
  type ICandidateSnapshot,
  type IContestant,
  type IMajor,
  type IMajorCsvFileMeta,
  type IResultScope,
  type IVotingEvent,
  type IVotingSession,
} from "../models/index.js";
import {
  assertCanActivateMode,
  assertValidTieOverride,
} from "../services/election-rules.service.js";
import {
  assertMajorMinimumCandidates,
  assertNoCrossCategoryRollCollision,
  buildMajorCsvStats,
  deleteMajorCategoryImportBatch,
  deleteMajorImportBatch,
  getMajorCategoryImportBatchById,
  getMajorImportBatchById,
  getOrCreateControl,
  mergeMajorCsvCandidates,
  refreshSessionResults,
  resolveWholeMajorEntries,
  storeMajorCategoryImportBatch,
  takeMajorImportBatch,
  toCandidateSnapshots,
  wholeMajorEntrySchema,
} from "../services/election.service.js";
import { getOrCreateSettings } from "../services/settings.service.js";
import {
  ContestantCsvValidationError,
  parseMajorCategoryCsv,
} from "../utils/contestants.csv.js";
import { HttpError } from "../utils/http-error.js";

const eventCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    description: z.string().trim().max(10_000).nullable().optional(),
    electionMode: z.enum(["WHOLE", "BY_MAJOR"]),
    sessionInputType: z.enum(["MANUAL_NUMBER", "MAJOR_SELECTION", "CANDIDATE_LIST"]).optional(),
    kingMinBib: z.number().int().min(1).nullable().optional(),
    kingMaxBib: z.number().int().min(1).nullable().optional(),
    queenMinBib: z.number().int().min(1).nullable().optional(),
    queenMaxBib: z.number().int().min(1).nullable().optional(),
    defaultDurationSeconds: z.number().int().min(60).max(43_200).default(7200),
    status: z.enum(["DRAFT", "ACTIVE", "COMPLETED", "ARCHIVED"]).optional(),
    majorImportBatchIds: z.array(z.string().trim().min(1)).min(1).optional(),
    kingImportBatchId: z.string().trim().min(1).optional(),
    queenImportBatchId: z.string().trim().min(1).optional(),
    wholeMajorEntries: z.array(wholeMajorEntrySchema).min(1).optional(),
  })
  .strict();

const eventPatchSchema = eventCreateSchema.partial();

const sessionCreateSchema = z
  .object({
    eventId: z.string().trim().min(1),
    name: z.string().trim().min(1).max(255),
    durationSeconds: z.number().int().min(60).max(43_200).optional(),
  })
  .strict();

const confirmSchema = z.object({ contestantId: z.string().trim().min(1) }).strict();
const overrideSchema = z
  .object({ contestantId: z.string().trim().min(1), reason: z.string().trim().min(10).max(2000) })
  .strict();
const archiveResetSchema = z
  .object({
    newSessionName: z
      .string()
      .trim()
      .min(1, "Replacement session name is required")
      .max(255, "Replacement session name must be 255 characters or fewer"),
  })
  .strict();

function validateBibRange(
  minBib: number | null | undefined,
  maxBib: number | null | undefined,
  label: string,
) {
  const hasMin = minBib !== null && minBib !== undefined;
  const hasMax = maxBib !== null && maxBib !== undefined;
  if (hasMin !== hasMax) {
    throw new HttpError(400, `${label} requires both minimum and maximum bib numbers`);
  }
  if (hasMin && hasMax && minBib > maxBib) {
    throw new HttpError(
      400,
      `${label} minimum bib number (${minBib}) cannot exceed maximum bib number (${maxBib})`,
    );
  }
}

async function releaseControlLock(sessionId: mongoose.Types.ObjectId) {
  await ElectionControlModel.updateOne(
    { _id: "singleton", activeSessionId: sessionId },
    { $set: { activeMode: null, activeEventId: null, activeSessionId: null, lockedAt: null } },
  );
}

const majorCsvMultipart = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 4 },
}).single("file");

export const uploadMajorEventCsv: RequestHandler = (req, res, next) => {
  majorCsvMultipart(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof MulterError && err.code === "LIMIT_FILE_SIZE") {
      return next(new HttpError(413, "CSV file must be 2 MB or smaller"));
    }
    next(new HttpError(400, "Upload a single CSV file in the file field"));
  });
};

function requireOid(raw: unknown, label = "ID"): mongoose.Types.ObjectId {
  if (typeof raw !== "string" || !mongoose.isValidObjectId(raw)) {
    throw new HttpError(400, `Invalid ${label}`);
  }
  return new mongoose.Types.ObjectId(raw);
}

export const getControl: RequestHandler = async (_req, res) => {
  const [settings, control] = await Promise.all([getOrCreateSettings(), getOrCreateControl()]);
  const [activeEvent, activeSession] = await Promise.all([
    control.activeEventId
      ? VotingEventModel.findById(control.activeEventId).lean<IVotingEvent | null>()
      : Promise.resolve(null),
    control.activeSessionId
      ? VotingSessionModel.findById(control.activeSessionId).lean<IVotingSession | null>()
      : Promise.resolve(null),
  ]);
  const activeMode = control.activeMode;
  res.json({
    success: true,
    control: {
      activeMode,
      activeEventId: activeEvent ? activeEvent._id.toString() : null,
      activeEventName: activeEvent?.name ?? null,
      activeSessionId: activeSession ? activeSession._id.toString() : null,
      activeSessionName: activeSession?.name ?? null,
      activeSessionStatus: activeSession?.status ?? null,
      lockedAt: control.lockedAt ? control.lockedAt.toISOString() : null,
      blockedMode: activeMode === "WHOLE" ? "BY_MAJOR" : activeMode === "BY_MAJOR" ? "WHOLE" : null,
      votingSystemLocked: settings.votingSystemLocked,
      reason: settings.votingSystemLocked
        ? "The voting system is locked by a Super Admin."
        : activeMode
          ? `${activeMode} mode is reserved by active session "${activeSession?.name ?? ""}" (${activeSession?.status ?? ""}).`
          : null,
      releaseRequirement: activeMode
        ? `Complete or cancel "${activeSession?.name ?? "the active session"}" to release ${activeMode} mode.`
        : null,
    },
  });
};

export const listEvents: RequestHandler = async (_req, res) => {
  const [events, sessions, ballotAgg] = await Promise.all([
    VotingEventModel.find().sort({ createdAt: -1 }).lean<IVotingEvent[]>(),
    VotingSessionModel.find().lean<IVotingSession[]>(),
    BallotModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $group: { _id: "$sessionId", count: { $sum: 1 } } },
    ]),
  ]);
  const votesBySession = new Map(ballotAgg.map((b) => [b._id.toString(), b.count]));
  const votesByEvent = new Map<string, number>();
  const sessionsByEvent = new Map<string, IVotingSession[]>();
  for (const s of sessions) {
    const k = s.eventId.toString();
    votesByEvent.set(k, (votesByEvent.get(k) ?? 0) + (votesBySession.get(s._id.toString()) ?? 0));
    const list = sessionsByEvent.get(k) ?? [];
    list.push(s);
    sessionsByEvent.set(k, list);
  }

  res.json({
    success: true,
    events: events.map((ev) => {
      const imported = ev.importedCandidates ?? [];
      const kingCandidateCount = imported.filter((c) => c.category === "KING").length;
      const queenCandidateCount = imported.filter((c) => c.category === "QUEEN").length;
      const majorCount = new Set(imported.map((c) => c.majorId.toString())).size;
      const hasBoth = kingCandidateCount > 0 && queenCandidateCount > 0;
      const majorCsvStats = buildMajorCsvStats(imported, ev.csvFilesByMajor ?? []);
      const evSessions = sessionsByEvent.get(ev._id.toString()) ?? [];
      return {
        id: ev._id.toString(),
        name: ev.name,
        description: ev.description,
        status: ev.status,
        electionMode: ev.electionMode,
        sessionInputType: ev.sessionInputType,
        kingMinBib: ev.kingMinBib,
        kingMaxBib: ev.kingMaxBib,
        queenMinBib: ev.queenMinBib,
        queenMaxBib: ev.queenMaxBib,
        defaultDurationSeconds: ev.defaultDurationSeconds,
        candidateCount: imported.length > 0 ? imported.length : ev.candidateIds.length,
        kingCandidateCount,
        queenCandidateCount,
        majorCount,
        majorCsvStats,
        sessionCount: evSessions.length,
        hasCsvImport:
          ev.electionMode === "BY_MAJOR"
            ? majorCsvStats.length > 0 && majorCsvStats.every((m) => m.meetsMinimum)
            : false,
        hasWholeMajors: ev.electionMode === "WHOLE" ? hasBoth && majorCount > 0 : false,
        votesCast: votesByEvent.get(ev._id.toString()) ?? 0,
        createdAt: ev.createdAt.toISOString(),
      };
    }),
  });
};

export const previewMajorEventImport: RequestHandler = async (req, res) => {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a CSV file to preview");
  if (extname(file.originalname).toLowerCase() !== ".csv") {
    throw new HttpError(415, "Only .csv files are accepted");
  }
  const rawMajorId =
    typeof req.body?.majorId === "string"
      ? req.body.majorId.trim()
      : typeof req.body?.targetMajorId === "string"
        ? req.body.targetMajorId.trim()
        : "";
  if (!rawMajorId) {
    throw new HttpError(400, "Select a target major category for the CSV file");
  }
  if (!mongoose.isValidObjectId(rawMajorId)) {
    throw new HttpError(400, "Invalid target major ID");
  }

  const allMajors = await MajorModel.find().lean<IMajor[]>();
  const targetDoc = allMajors.find((m) => m._id.toString() === rawMajorId);
  if (!targetDoc || !targetDoc.isActive) {
    throw new HttpError(400, "Selected target major is not active");
  }

  const targetMajor = { id: targetDoc._id.toString(), name: targetDoc.name, code: targetDoc.code };
  const otherMajors = allMajors
    .filter((m) => m._id.toString() !== targetMajor.id)
    .map((m) => ({ id: m._id.toString(), name: m.name, code: m.code }));

  let preview;
  try {
    preview = parseMajorCategoryCsv(file.buffer, targetMajor, otherMajors, file.originalname);
  } catch (error) {
    if (error instanceof ContestantCsvValidationError) {
      throw new HttpError(400, error.message);
    }
    throw error;
  }

  const batchId = storeMajorCategoryImportBatch({
    actorId: req.mongoUser!.id,
    majorId: targetMajor.id,
    majorCode: targetMajor.code,
    majorName: targetMajor.name,
    filename: preview.filename,
    boyCount: preview.boyCount,
    girlCount: preview.girlCount,
    rows: preview.normalizedRecords,
  });

  res.json({
    success: true,
    preview: { batchId, ...preview },
  });
};

export const createEvent: RequestHandler = async (req, res) => {
  const parsed = eventCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid voting event payload");
  }
  const defaultInput =
    parsed.data.electionMode === "WHOLE" ? "MAJOR_SELECTION" : "MANUAL_NUMBER";

  let importedCandidates: ICandidateSnapshot[];
  let csvFilesByMajor: IMajorCsvFileMeta[] = [];
  const consumedBatchIds: string[] = [];
  const consumedCategoryBatchIds: string[] = [];
  let kingMinBib: number | null = null;
  let kingMaxBib: number | null = null;
  let queenMinBib: number | null = null;
  let queenMaxBib: number | null = null;

  if (parsed.data.electionMode === "BY_MAJOR") {
    if (parsed.data.wholeMajorEntries !== undefined) {
      throw new HttpError(400, "wholeMajorEntries is only valid for WHOLE events");
    }
    kingMinBib = parsed.data.kingMinBib === undefined ? 1 : parsed.data.kingMinBib;
    kingMaxBib = parsed.data.kingMaxBib === undefined ? 20 : parsed.data.kingMaxBib;
    queenMinBib = parsed.data.queenMinBib === undefined ? 1 : parsed.data.queenMinBib;
    queenMaxBib = parsed.data.queenMaxBib === undefined ? 20 : parsed.data.queenMaxBib;
    validateBibRange(kingMinBib, kingMaxBib, "King");
    validateBibRange(queenMinBib, queenMaxBib, "Queen");

    if (parsed.data.majorImportBatchIds && parsed.data.majorImportBatchIds.length > 0) {
      if (
        parsed.data.kingImportBatchId !== undefined ||
        parsed.data.queenImportBatchId !== undefined
      ) {
        throw new HttpError(400, "Use either majorImportBatchIds or legacy King/Queen batch IDs, not both");
      }
      const batches = parsed.data.majorImportBatchIds.map((id) =>
        getMajorCategoryImportBatchById(id, req.mongoUser!.id),
      );
      const seenMajorIds = new Set<string>();
      for (const b of batches) {
        if (seenMajorIds.has(b.majorId)) {
          throw new HttpError(400, `Duplicate CSV upload for major ${b.majorCode}`);
        }
        seenMajorIds.add(b.majorId);
      }
      importedCandidates = mergeMajorCsvCandidates([], batches);
      assertMajorMinimumCandidates(importedCandidates, 400);
      csvFilesByMajor = batches.map((b) => ({
        majorId: new mongoose.Types.ObjectId(b.majorId),
        majorCode: b.majorCode,
        filename: b.filename,
        boyCount: b.boyCount,
        girlCount: b.girlCount,
        uploadedAt: new Date(),
      }));
      consumedCategoryBatchIds.push(...parsed.data.majorImportBatchIds);
    } else if (parsed.data.kingImportBatchId && parsed.data.queenImportBatchId) {
      const kingRows = takeMajorImportBatch(parsed.data.kingImportBatchId, req.mongoUser!.id, "KING");
      const queenRows = takeMajorImportBatch(
        parsed.data.queenImportBatchId,
        req.mongoUser!.id,
        "QUEEN",
      );
      const kingSnaps = toCandidateSnapshots(kingRows);
      const queenSnaps = toCandidateSnapshots(queenRows);
      assertNoCrossCategoryRollCollision(kingSnaps, queenSnaps);
      importedCandidates = [...kingSnaps, ...queenSnaps];
      assertMajorMinimumCandidates(importedCandidates, 400);
      consumedBatchIds.push(parsed.data.kingImportBatchId, parsed.data.queenImportBatchId);
    } else {
      throw new HttpError(
        400,
        "Major King & Queen events require at least one target major CSV (minimum 15 Boys & 15 Girls per major)",
      );
    }
  } else {
    if (
      parsed.data.majorImportBatchIds !== undefined ||
      parsed.data.kingImportBatchId !== undefined ||
      parsed.data.queenImportBatchId !== undefined
    ) {
      throw new HttpError(400, "CSV import batches are only valid for BY_MAJOR events");
    }
    if (!parsed.data.wholeMajorEntries || parsed.data.wholeMajorEntries.length === 0) {
      throw new HttpError(
        400,
        "The Whole events require at least one major with its King and Queen data",
      );
    }
    importedCandidates = await resolveWholeMajorEntries(parsed.data.wholeMajorEntries);
  }

  const doc = await VotingEventModel.create({
    name: parsed.data.name,
    description: parsed.data.description ?? null,
    electionMode: parsed.data.electionMode,
    sessionInputType: parsed.data.sessionInputType ?? defaultInput,
    kingMinBib,
    kingMaxBib,
    queenMinBib,
    queenMaxBib,
    defaultDurationSeconds: parsed.data.defaultDurationSeconds,
    status: parsed.data.status ?? "DRAFT",
    candidateIds: [],
    importedCandidates,
    csvFilesByMajor,
  });

  for (const id of consumedBatchIds) deleteMajorImportBatch(id);
  for (const id of consumedCategoryBatchIds) deleteMajorCategoryImportBatch(id);

  const majorTotal = new Set(importedCandidates.map((c) => c.majorId.toString())).size;
  const activitySubtitle =
    doc.electionMode === "BY_MAJOR"
      ? `Major mode · ${importedCandidates.length} CSV candidates`
      : `Whole mode · ${majorTotal} major${majorTotal === 1 ? "" : "s"} · ${importedCandidates.length} candidates`;

  await ActivityLogModel.create({
    kind: "EVENT_CREATED",
    title: `Event created: ${doc.name}`,
    subtitle: activitySubtitle,
    sessionId: null,
    at: new Date(),
  });
  res.status(201).json({
    success: true,
    event: {
      id: doc._id.toString(),
      electionMode: doc.electionMode,
      candidateCount: importedCandidates.length,
    },
  });
};

export const updateEvent: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.eventId)) throw new HttpError(400, "Invalid event ID");
  const parsed = eventPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid event update payload");
  }
  const ev = await VotingEventModel.findById(req.params.eventId);
  if (!ev) throw new HttpError(404, "Voting event not found");

  const existingSessions = await VotingSessionModel.find({ eventId: ev._id }, { status: 1 }).lean();
  const hasActiveSession = existingSessions.some(
    (s) => s.status === "RUNNING" || s.status === "PAUSED",
  );
  const hasLockedRosterSession = existingSessions.some(
    (s) => s.status === "READY" || s.status === "RUNNING" || s.status === "PAUSED" || s.status === "COMPLETED",
  );
  const hasNonCancelledSession = existingSessions.some((s) => s.status !== "CANCELLED");

  if (ev.status === "ARCHIVED") {
    throw new HttpError(409, "Archived events cannot be modified");
  }
  if (ev.status === "COMPLETED") {
    const requestedKeys = Object.keys(parsed.data);
    const isArchiveOnly = requestedKeys.length === 1 && parsed.data.status === "ARCHIVED";
    if (!isArchiveOnly) {
      throw new HttpError(409, "Completed events can only be archived");
    }
  }

  if (parsed.data.status !== undefined && parsed.data.status !== ev.status) {
    if (parsed.data.status === "DRAFT" && hasNonCancelledSession) {
      throw new HttpError(
        409,
        "Cannot revert event to DRAFT while it has non-cancelled sessions",
      );
    }
    if (
      (parsed.data.status === "COMPLETED" || parsed.data.status === "ARCHIVED") &&
      hasActiveSession
    ) {
      throw new HttpError(
        409,
        "Complete or cancel active sessions before completing or archiving this event",
      );
    }
  }

  const nextMode = parsed.data.electionMode ?? ev.electionMode;
  if (parsed.data.electionMode !== undefined && parsed.data.electionMode !== ev.electionMode) {
    if (existingSessions.length > 0) {
      throw new HttpError(
        409,
        "Cannot change election mode after voting sessions have been created",
      );
    }
    if (ev.status !== "DRAFT") {
      throw new HttpError(409, "Election mode can only be changed on DRAFT events");
    }
  }

  if (nextMode === "BY_MAJOR" && parsed.data.wholeMajorEntries !== undefined) {
    throw new HttpError(400, "wholeMajorEntries is only valid for WHOLE events");
  }
  if (
    nextMode === "WHOLE" &&
    (parsed.data.majorImportBatchIds !== undefined ||
      parsed.data.kingImportBatchId !== undefined ||
      parsed.data.queenImportBatchId !== undefined)
  ) {
    throw new HttpError(400, "CSV import batches are only valid for BY_MAJOR events");
  }

  const touchesRoster =
    parsed.data.majorImportBatchIds !== undefined ||
    parsed.data.kingImportBatchId !== undefined ||
    parsed.data.queenImportBatchId !== undefined ||
    parsed.data.wholeMajorEntries !== undefined;
  if (touchesRoster && (ev.status !== "DRAFT" || hasLockedRosterSession)) {
    throw new HttpError(
      409,
      "Candidate rosters can only be modified while the event is DRAFT and has no READY, active, or completed sessions",
    );
  }

  const touchesBibRanges =
    parsed.data.kingMinBib !== undefined ||
    parsed.data.kingMaxBib !== undefined ||
    parsed.data.queenMinBib !== undefined ||
    parsed.data.queenMaxBib !== undefined;
  if (touchesBibRanges && hasActiveSession) {
    throw new HttpError(409, "Cannot change bib ranges while a session is active");
  }

  let nextImported = [...(ev.importedCandidates ?? [])];
  let nextCsvMeta = [...(ev.csvFilesByMajor ?? [])];
  const consumedBatchIds: string[] = [];
  const consumedCategoryBatchIds: string[] = [];
  let replacedWholeEntries = false;

  if (nextMode === "BY_MAJOR") {
    const nextKingMin =
      parsed.data.kingMinBib !== undefined ? parsed.data.kingMinBib : ev.kingMinBib;
    const nextKingMax =
      parsed.data.kingMaxBib !== undefined ? parsed.data.kingMaxBib : ev.kingMaxBib;
    const nextQueenMin =
      parsed.data.queenMinBib !== undefined ? parsed.data.queenMinBib : ev.queenMinBib;
    const nextQueenMax =
      parsed.data.queenMaxBib !== undefined ? parsed.data.queenMaxBib : ev.queenMaxBib;
    validateBibRange(nextKingMin, nextKingMax, "King");
    validateBibRange(nextQueenMin, nextQueenMax, "Queen");

    if (parsed.data.majorImportBatchIds && parsed.data.majorImportBatchIds.length > 0) {
      if (
        parsed.data.kingImportBatchId !== undefined ||
        parsed.data.queenImportBatchId !== undefined
      ) {
        throw new HttpError(400, "Use either majorImportBatchIds or legacy King/Queen batch IDs, not both");
      }
      const batches = parsed.data.majorImportBatchIds.map((id) =>
        getMajorCategoryImportBatchById(id, req.mongoUser!.id),
      );
      const seenMajorIds = new Set<string>();
      for (const b of batches) {
        if (seenMajorIds.has(b.majorId)) {
          throw new HttpError(400, `Duplicate CSV upload for major ${b.majorCode}`);
        }
        seenMajorIds.add(b.majorId);
      }
      const baseExisting = ev.electionMode === "BY_MAJOR" ? nextImported : [];
      nextImported = mergeMajorCsvCandidates(baseExisting, batches);
      assertMajorMinimumCandidates(nextImported, 400);
      const replacedSet = new Set(batches.map((b) => b.majorId));
      const keptMeta = ev.electionMode === "BY_MAJOR"
        ? nextCsvMeta.filter((m) => !replacedSet.has(m.majorId.toString()))
        : [];
      nextCsvMeta = [
        ...keptMeta,
        ...batches.map((b) => ({
          majorId: new mongoose.Types.ObjectId(b.majorId),
          majorCode: b.majorCode,
          filename: b.filename,
          boyCount: b.boyCount,
          girlCount: b.girlCount,
          uploadedAt: new Date(),
        })),
      ];
      consumedCategoryBatchIds.push(...parsed.data.majorImportBatchIds);
    } else {
      if (parsed.data.kingImportBatchId) {
        const kingRows = takeMajorImportBatch(parsed.data.kingImportBatchId, req.mongoUser!.id, "KING");
        nextImported = [
          ...toCandidateSnapshots(kingRows),
          ...nextImported.filter((c) => c.category !== "KING"),
        ];
        consumedBatchIds.push(parsed.data.kingImportBatchId);
      }
      if (parsed.data.queenImportBatchId) {
        const queenRows = takeMajorImportBatch(
          parsed.data.queenImportBatchId,
          req.mongoUser!.id,
          "QUEEN",
        );
        nextImported = [
          ...nextImported.filter((c) => c.category !== "QUEEN"),
          ...toCandidateSnapshots(queenRows),
        ];
        consumedBatchIds.push(parsed.data.queenImportBatchId);
      }

      const kings = nextImported.filter((c) => c.category === "KING");
      const queens = nextImported.filter((c) => c.category === "QUEEN");
      if (ev.electionMode !== "BY_MAJOR" && consumedBatchIds.length === 0) {
        throw new HttpError(
          400,
          "Switching to Major King & Queen requires at least one target major CSV (min. 15 Boys & 15 Girls)",
        );
      }
      if (kings.length === 0 || queens.length === 0) {
        throw new HttpError(
          400,
          "Major King & Queen events require at least 15 Boys and 15 Girls per major",
        );
      }
      assertNoCrossCategoryRollCollision(kings, queens);
      if (consumedBatchIds.length > 0) {
        assertMajorMinimumCandidates(nextImported, 400);
      }
    }
    ev.kingMinBib = nextKingMin;
    ev.kingMaxBib = nextKingMax;
    ev.queenMinBib = nextQueenMin;
    ev.queenMaxBib = nextQueenMax;
  } else {
    if (parsed.data.wholeMajorEntries) {
      nextImported = await resolveWholeMajorEntries(parsed.data.wholeMajorEntries);
      nextCsvMeta = [];
      replacedWholeEntries = true;
    } else if (ev.electionMode !== "WHOLE") {
      throw new HttpError(
        400,
        "Switching to The Whole requires at least one major with its King and Queen data",
      );
    }
    ev.kingMinBib = null;
    ev.kingMaxBib = null;
    ev.queenMinBib = null;
    ev.queenMaxBib = null;
  }

  if (parsed.data.name !== undefined) ev.name = parsed.data.name;
  if (parsed.data.description !== undefined) ev.description = parsed.data.description ?? null;
  if (parsed.data.electionMode !== undefined) {
    ev.electionMode = parsed.data.electionMode;
    if (parsed.data.sessionInputType === undefined) {
      ev.sessionInputType =
        parsed.data.electionMode === "WHOLE" ? "MAJOR_SELECTION" : "MANUAL_NUMBER";
    }
  }
  if (parsed.data.sessionInputType !== undefined) ev.sessionInputType = parsed.data.sessionInputType;
  if (parsed.data.defaultDurationSeconds !== undefined) {
    ev.defaultDurationSeconds = parsed.data.defaultDurationSeconds;
  }
  if (parsed.data.status !== undefined) ev.status = parsed.data.status;
  if (consumedBatchIds.length > 0 || consumedCategoryBatchIds.length > 0 || replacedWholeEntries) {
    ev.importedCandidates = nextImported;
    ev.csvFilesByMajor = nextCsvMeta;
    ev.candidateIds = [];
  }
  await ev.save();

  for (const id of consumedBatchIds) deleteMajorImportBatch(id);
  for (const id of consumedCategoryBatchIds) deleteMajorCategoryImportBatch(id);

  res.json({ success: true, event: { id: ev._id.toString(), status: ev.status } });
};

export const deleteEvent: RequestHandler = async (req, res) => {
  const eventOid = requireOid(req.params.eventId, "event ID");
  const exists = await VotingEventModel.exists({ _id: eventOid });
  if (!exists) throw new HttpError(404, "Event not found");

  const sessions = await VotingSessionModel.find({ eventId: eventOid }, { _id: 1, status: 1 }).lean();
  const sessionIds = sessions.map((s) => s._id);

  if (sessions.some((s) => s.status === "RUNNING" || s.status === "PAUSED")) {
    throw new HttpError(
      409,
      "Event has a running or paused session; complete or cancel it before deleting",
    );
  }
  const controlLock = await ElectionControlModel.exists({
    _id: "singleton",
    $or: [
      { activeEventId: eventOid },
      ...(sessionIds.length > 0 ? [{ activeSessionId: { $in: sessionIds } }] : []),
    ],
  });
  if (controlLock) {
    throw new HttpError(
      409,
      "Event is currently locked by ElectionControl; release the active mode before deleting",
    );
  }
  if (sessionIds.length > 0) {
    const [hasBallots, hasParticipation] = await Promise.all([
      BallotModel.exists({ sessionId: { $in: sessionIds } }),
      ParticipationModel.exists({ sessionId: { $in: sessionIds } }),
    ]);
    if (hasBallots || hasParticipation) {
      throw new HttpError(
        409,
        "Event has recorded ballots or participation and cannot be deleted; archive it instead",
      );
    }
    await Promise.all([
      ResultScopeModel.deleteMany({ sessionId: { $in: sessionIds } }),
      TieOverrideAuditModel.deleteMany({ sessionId: { $in: sessionIds } }),
      ActivityLogModel.deleteMany({ sessionId: { $in: sessionIds } }),
    ]);
    await VotingSessionModel.deleteMany({ eventId: eventOid });
  }

  const removed = await VotingEventModel.findByIdAndDelete(eventOid);
  if (!removed) throw new HttpError(404, "Event not found");
  res.json({ success: true, deleted: true });
};

export const listEventCandidates: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.eventId)) throw new HttpError(400, "Invalid event ID");
  const ev = await VotingEventModel.findById(req.params.eventId).lean<IVotingEvent | null>();
  if (!ev) throw new HttpError(404, "Event not found");
  if (ev.electionMode === "BY_MAJOR" || (ev.importedCandidates ?? []).length > 0) {
    res.json({
      success: true,
      candidates: (ev.importedCandidates ?? []).map((c) => ({
        contestantId: c.contestantId.toString(),
        bibNumber: c.bibNumber,
        rollNumber: c.rollNumber ?? null,
        name: c.name,
        majorId: c.majorId.toString(),
        majorName: c.majorCode || c.majorName,
        category: c.category,
      })),
    });
    return;
  }
  const [contestants, majors] = await Promise.all([
    ContestantModel.find({ _id: { $in: ev.candidateIds } }).lean<IContestant[]>(),
    MajorModel.find().lean<IMajor[]>(),
  ]);
  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
  res.json({
    success: true,
    candidates: contestants.map((c) => ({
      contestantId: c._id.toString(),
      bibNumber: c.bibNumber,
      rollNumber: null,
      name: c.name,
      majorId: c.majorId.toString(),
      majorName: majorMap.get(c.majorId.toString())?.code ?? "Unknown",
      category: c.category,
    })),
  });
};

export const confirmMajorEventImport: RequestHandler = async (req, res) => {
  const eventOid = requireOid(req.params.eventId, "event ID");
  const batchId = typeof req.body?.batchId === "string" ? req.body.batchId.trim() : "";
  if (!batchId) {
    throw new HttpError(400, "Missing CSV import preview batchId");
  }
  const ev = await VotingEventModel.findById(eventOid);
  if (!ev) throw new HttpError(404, "Event not found");
  if (ev.status !== "DRAFT") {
    throw new HttpError(409, "CSV imports are only allowed on DRAFT events");
  }
  if (ev.electionMode !== "BY_MAJOR") {
    throw new HttpError(400, "Event CSV import applies to Major King & Queen events only");
  }
  let categoryBatch = null;
  try {
    categoryBatch = getMajorCategoryImportBatchById(batchId, req.mongoUser!.id);
  } catch (error) {
    if (!(error instanceof HttpError) || error.statusCode !== 404) throw error;
  }

  if (categoryBatch) {
    const merged = mergeMajorCsvCandidates(ev.importedCandidates ?? [], [categoryBatch]);
    assertMajorMinimumCandidates(merged, 400);
    const keptMeta = (ev.csvFilesByMajor ?? []).filter(
      (m) => m.majorId.toString() !== categoryBatch.majorId,
    );
    ev.importedCandidates = merged;
    ev.csvFilesByMajor = [
      ...keptMeta,
      {
        majorId: new mongoose.Types.ObjectId(categoryBatch.majorId),
        majorCode: categoryBatch.majorCode,
        filename: categoryBatch.filename,
        boyCount: categoryBatch.boyCount,
        girlCount: categoryBatch.girlCount,
        uploadedAt: new Date(),
      },
    ];
    ev.candidateIds = [];
    await ev.save();
    deleteMajorCategoryImportBatch(batchId);
    await ActivityLogModel.create({
      kind: "EVENT_CSV_IMPORTED",
      title: `Imported ${categoryBatch.majorCode} CSV for ${ev.name}`,
      subtitle: `${categoryBatch.boyCount} Boys, ${categoryBatch.girlCount} Girls`,
      sessionId: null,
      at: new Date(),
    });
    res.json({
      success: true,
      importedCount: categoryBatch.rows.length,
      majorId: categoryBatch.majorId,
      majorCode: categoryBatch.majorCode,
      boyCount: categoryBatch.boyCount,
      girlCount: categoryBatch.girlCount,
      kingCandidateCount: merged.filter((c) => c.category === "KING").length,
      queenCandidateCount: merged.filter((c) => c.category === "QUEEN").length,
    });
    return;
  }

  const batchMeta = getMajorImportBatchById(batchId, req.mongoUser!.id);
  const rows = takeMajorImportBatch(batchId, req.mongoUser!.id, batchMeta.category);
  const incoming = toCandidateSnapshots(rows);
  const other = (ev.importedCandidates ?? []).filter((c) => c.category !== batchMeta.category);
  const kings = batchMeta.category === "KING" ? incoming : other;
  const queens = batchMeta.category === "QUEEN" ? incoming : other;
  assertNoCrossCategoryRollCollision(kings, queens);
  assertMajorMinimumCandidates([...kings, ...queens], 400);

  ev.importedCandidates = [...kings, ...queens];
  ev.candidateIds = [];
  await ev.save();
  deleteMajorImportBatch(batchId);
  await ActivityLogModel.create({
    kind: "EVENT_CSV_IMPORTED",
    title: `Imported ${batchMeta.category === "KING" ? "King" : "Queen"} CSV for ${ev.name}`,
    subtitle: `${incoming.length} candidates loaded`,
    sessionId: null,
    at: new Date(),
  });
  res.json({
    success: true,
    importedCount: incoming.length,
    category: batchMeta.category,
    kingCandidateCount: kings.length,
    queenCandidateCount: queens.length,
  });
};

export const assignEventCandidates: RequestHandler = async (req, _res) => {
  void _res;
  if (!mongoose.isValidObjectId(req.params.eventId)) throw new HttpError(400, "Invalid event ID");
  const ev = await VotingEventModel.findById(req.params.eventId).lean<IVotingEvent | null>();
  if (!ev) throw new HttpError(404, "Event not found");
  if (ev.electionMode === "BY_MAJOR") {
    throw new HttpError(
      400,
      "Major King & Queen events require CSV import (Serial No., Roll No., Name) instead of manual assignment",
    );
  }
  throw new HttpError(
    400,
    "The Whole events must be configured with per-major King & Queen entries rather than separate candidate assignments",
  );
};

export const listSessions: RequestHandler = async (req, res) => {
  const eventId =
    typeof req.query.event_id === "string" && mongoose.isValidObjectId(req.query.event_id)
      ? req.query.event_id
      : undefined;
  const [sessions, events] = await Promise.all([
    VotingSessionModel.find(eventId ? { eventId } : {}).sort({ createdAt: -1 }).lean<IVotingSession[]>(),
    VotingEventModel.find().lean<IVotingEvent[]>(),
  ]);
  const eventMap = new Map(events.map((e) => [e._id.toString(), e]));
  res.json({
    success: true,
    sessions: sessions.map((s) => ({
      id: s._id.toString(),
      eventId: s.eventId.toString(),
      eventName: eventMap.get(s.eventId.toString())?.name ?? "Event",
      name: s.name,
      electionMode: s.electionMode,
      status: s.status,
      durationSeconds: s.durationSeconds,
      deadlineAt: s.deadlineAt ? s.deadlineAt.toISOString() : null,
      remainingMs: s.remainingMs,
      startedAt: s.startedAt ? s.startedAt.toISOString() : null,
      completedAt: s.completedAt ? s.completedAt.toISOString() : null,
      archivedFromSessionId: s.archivedFromSessionId ? s.archivedFromSessionId.toString() : null,
    })),
  });
};

export const createSession: RequestHandler = async (req, res) => {
  const parsed = sessionCreateSchema.safeParse(req.body);
  if (!parsed.success || !mongoose.isValidObjectId(parsed.data.eventId)) {
    throw new HttpError(400, "Invalid session payload");
  }
  const ev = await VotingEventModel.findById(parsed.data.eventId).lean<IVotingEvent | null>();
  if (!ev) throw new HttpError(404, "Event not found");
  if (ev.status === "COMPLETED" || ev.status === "ARCHIVED") {
    throw new HttpError(409, `Cannot create a voting session for a ${ev.status} event`);
  }
  const doc = await VotingSessionModel.create({
    eventId: ev._id,
    name: parsed.data.name,
    electionMode: ev.electionMode,
    durationSeconds: parsed.data.durationSeconds ?? ev.defaultDurationSeconds,
    status: "DRAFT",
  });
  res.status(201).json({
    success: true,
    session: { id: doc._id.toString(), electionMode: doc.electionMode },
  });
};

export function createSessionTransitionHandler(
  action: "ready" | "start" | "pause" | "resume" | "complete" | "cancel",
): RequestHandler {
  return async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.sessionId)) throw new HttpError(400, "Invalid session ID");
    const [settings, control, session] = await Promise.all([
      getOrCreateSettings(),
      getOrCreateControl(),
      VotingSessionModel.findById(req.params.sessionId),
    ]);
    if (!session) throw new HttpError(404, "Voting session not found");

    if (action === "ready") {
      if (session.status !== "DRAFT") throw new HttpError(409, "Only DRAFT sessions can be prepared");
      session.status = "READY";
      await session.save();
    } else if (action === "start") {
      if (session.status !== "READY") throw new HttpError(409, "Only READY sessions can be started");
      const activeSess = control.activeSessionId
        ? await VotingSessionModel.findById(control.activeSessionId).lean()
        : null;
      assertCanActivateMode({
        votingSystemLocked: settings.votingSystemLocked,
        activeMode: control.activeMode,
        activeSessionId: control.activeSessionId?.toString() ?? null,
        activeSessionName: activeSess?.name ?? null,
        targetMode: session.electionMode,
        targetSessionId: session._id.toString(),
      });

      const locked = await ElectionControlModel.findOneAndUpdate(
        { _id: "singleton", $or: [{ activeMode: null }, { activeSessionId: session._id }] },
        {
          $set: {
            activeMode: session.electionMode,
            activeEventId: session.eventId,
            activeSessionId: session._id,
            lockedAt: new Date(),
            updatedBy: new mongoose.Types.ObjectId(req.mongoUser!.id),
          },
        },
        { new: true },
      );
      if (!locked) {
        throw new HttpError(409, "Another election mode was activated concurrently");
      }

      try {
        const ev = await VotingEventModel.findById(session.eventId).lean<IVotingEvent | null>();
        if (!ev) throw new HttpError(404, "Parent voting event not found");
        if (ev.status === "COMPLETED" || ev.status === "ARCHIVED") {
          throw new HttpError(409, `Cannot start a session for a ${ev.status} event`);
        }
        if (session.electionMode === "BY_MAJOR") {
          const imported = ev.importedCandidates ?? [];
          assertMajorMinimumCandidates(imported, 409);
          session.candidateSnapshots = imported.map((c) => ({
            contestantId: c.contestantId,
            bibNumber: c.bibNumber,
            rollNumber: c.rollNumber ?? null,
            name: c.name,
            majorId: c.majorId,
            majorCode: c.majorCode,
            majorName: c.majorName,
            category: c.category,
          }));
        } else if ((ev.importedCandidates ?? []).length > 0) {
          const imported = ev.importedCandidates;
          if (
            !imported.some((c) => c.category === "KING") ||
            !imported.some((c) => c.category === "QUEEN")
          ) {
            throw new HttpError(
              409,
              "Add at least one major with King and Queen data before starting",
            );
          }
          session.candidateSnapshots = imported.map((c) => ({
            contestantId: c.contestantId,
            bibNumber: c.bibNumber,
            rollNumber: c.rollNumber ?? null,
            name: c.name,
            majorId: c.majorId,
            majorCode: c.majorCode,
            majorName: c.majorName,
            category: c.category,
          }));
        } else if (ev.candidateIds.length > 0) {
          const [contestants, majors] = await Promise.all([
            ContestantModel.find({ _id: { $in: ev.candidateIds } }).lean<IContestant[]>(),
            MajorModel.find().lean<IMajor[]>(),
          ]);
          if (
            !contestants.some((c) => c.category === "KING") ||
            !contestants.some((c) => c.category === "QUEEN")
          ) {
            throw new HttpError(
              409,
              "Assign at least one King and one Queen candidate before starting",
            );
          }
          const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
          session.candidateSnapshots = contestants.map((c) => {
            const m = majorMap.get(c.majorId.toString());
            return {
              contestantId: c._id,
              bibNumber: c.bibNumber,
              rollNumber: null,
              name: c.name,
              majorId: c.majorId,
              majorCode: m?.code ?? "—",
              majorName: m?.name ?? "Unknown",
              category: c.category,
            };
          });
        } else {
          throw new HttpError(
            409,
            "Add at least one major with King and Queen data before starting a The Whole session",
          );
        }
        const now = new Date();
        session.status = "RUNNING";
        session.startedAt = now;
        session.deadlineAt = new Date(now.getTime() + session.durationSeconds * 1000);
        session.remainingMs = null;
        await session.save();
        if (ev.status === "DRAFT") {
          await VotingEventModel.updateOne({ _id: ev._id }, { $set: { status: "ACTIVE" } });
        }
      } catch (error) {
        await releaseControlLock(session._id).catch(() => undefined);
        throw error;
      }
    } else if (action === "pause") {
      if (session.status !== "RUNNING") throw new HttpError(409, "Only RUNNING sessions can be paused");
      const now = new Date();
      session.remainingMs = session.deadlineAt
        ? Math.max(0, session.deadlineAt.getTime() - now.getTime())
        : 0;
      session.pausedAt = now;
      session.deadlineAt = null;
      session.status = "PAUSED";
      await session.save();
    } else if (action === "resume") {
      if (session.status !== "PAUSED") throw new HttpError(409, "Only PAUSED sessions can be resumed");
      assertCanActivateMode({
        votingSystemLocked: settings.votingSystemLocked,
        activeMode: control.activeMode,
        activeSessionId: control.activeSessionId?.toString() ?? null,
        activeSessionName: session.name,
        targetMode: session.electionMode,
        targetSessionId: session._id.toString(),
      });
      const rem = session.remainingMs ?? 0;
      if (rem <= 0) throw new HttpError(409, "No remaining duration");
      session.status = "RUNNING";
      session.deadlineAt = new Date(Date.now() + rem);
      session.remainingMs = null;
      session.pausedAt = null;
      await session.save();
    } else if (action === "complete") {
      if (session.status !== "RUNNING" && session.status !== "PAUSED") {
        throw new HttpError(409, "Only RUNNING or PAUSED sessions can be completed");
      }
      session.status = "COMPLETED";
      session.completedAt = new Date();
      session.deadlineAt = null;
      session.remainingMs = null;
      await session.save();
      await releaseControlLock(session._id);
    } else {
      if (!["DRAFT", "READY", "PAUSED"].includes(session.status)) {
        throw new HttpError(409, "Only DRAFT, READY, or PAUSED sessions can be cancelled");
      }
      session.status = "CANCELLED";
      session.cancelledAt = new Date();
      session.deadlineAt = null;
      session.remainingMs = null;
      await session.save();
      await releaseControlLock(session._id);
    }

    await ActivityLogModel.create({
      kind: `SESSION_${action.toUpperCase()}`,
      title: `Session ${action}: ${session.name}`,
      subtitle: `Authorized by ${req.mongoUser!.name}`,
      sessionId: session._id,
      at: new Date(),
    });

    res.json({
      success: true,
      session: { id: session._id.toString(), status: session.status, electionMode: session.electionMode },
    });
  };
}

export const archiveResetSession: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.sessionId)) throw new HttpError(400, "Invalid session ID");
  const parsed = archiveResetSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Replacement session name is required");
  }
  const newSessionName = parsed.data.newSessionName;
  const old = await VotingSessionModel.findById(req.params.sessionId);
  if (!old) throw new HttpError(404, "Session not found");
  if (old.status === "CANCELLED") throw new HttpError(409, "Cancelled sessions cannot be reset again");

  if (old.status === "RUNNING" || old.status === "PAUSED") {
    old.status = "COMPLETED";
    old.completedAt = new Date();
    old.deadlineAt = null;
    old.remainingMs = null;
    await old.save();
    await releaseControlLock(old._id);
  } else if (old.status === "DRAFT" || old.status === "READY") {
    old.status = "CANCELLED";
    old.cancelledAt = new Date();
    await old.save();
  }

  const replacement = await VotingSessionModel.create({
    eventId: old.eventId,
    name: newSessionName,
    electionMode: old.electionMode,
    durationSeconds: old.durationSeconds,
    status: "DRAFT",
    archivedFromSessionId: old._id,
  });

  await ActivityLogModel.create({
    kind: "SESSION_ARCHIVED_RESET",
    title: `Archived & Reset: ${old.name}`,
    subtitle: `Preserved all ballots; created "${newSessionName}"`,
    sessionId: replacement._id,
    at: new Date(),
  });

  res.status(201).json({
    success: true,
    archivedSessionId: old._id.toString(),
    newSessionId: replacement._id.toString(),
    electionMode: old.electionMode,
  });
};

export const refreshResults: RequestHandler = async (req, res) => {
  const sessionOid = requireOid(req.params.sessionId, "session ID");
  const scopeCount = await refreshSessionResults(sessionOid.toString());
  res.json({ success: true, sessionId: sessionOid.toString(), scopeCount });
};

export const getSessionResults: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.sessionId)) throw new HttpError(400, "Invalid session ID");
  const [settings, session] = await Promise.all([
    getOrCreateSettings(),
    VotingSessionModel.findById(req.params.sessionId).lean<IVotingSession | null>(),
  ]);
  if (!session) throw new HttpError(404, "Session not found");
  const [ev, ballotsCast, distinctParticipants, scopes] = await Promise.all([
    VotingEventModel.findById(session.eventId).lean<IVotingEvent | null>(),
    BallotModel.countDocuments({ sessionId: session._id }),
    ParticipationModel.countDocuments({ sessionId: session._id }),
    ResultScopeModel.find({ sessionId: session._id }).sort({ majorName: 1, category: 1 }).lean<IResultScope[]>(),
  ]);
  const isLive = session.status === "RUNNING" || session.status === "PAUSED";
  const votesHidden = Boolean(
    settings.hideLiveVoteCounts && isLive && req.mongoUser!.role !== "SUPER_ADMIN",
  );

  res.json({
    success: true,
    session: {
      id: session._id.toString(),
      eventId: session.eventId.toString(),
      eventName: ev?.name ?? "Event",
      name: session.name,
      electionMode: session.electionMode,
      status: session.status,
      deadlineAt: session.deadlineAt ? session.deadlineAt.toISOString() : null,
      remainingMs: session.remainingMs,
      ballotsCast,
      distinctParticipants,
    },
    votesHidden,
    scopes: scopes.map((s) => {
      const orderedCandidates = votesHidden
        ? [...s.candidates].sort((a, b) =>
            a.bibNumber.localeCompare(b.bibNumber, undefined, { numeric: true }),
          )
        : s.candidates;
      return {
        id: s._id.toString(),
        majorId: s.majorId ? s.majorId.toString() : null,
        majorName: s.majorName,
        category: s.category,
        status: votesHidden && !s.winner ? "PENDING" : s.status,
        candidates: orderedCandidates.map((c) => ({
          contestantId: c.contestantId.toString(),
          bibNumber: c.bibNumber,
          name: c.name,
          majorId: c.majorId.toString(),
          majorName: c.majorName,
          voteCount: votesHidden ? null : c.voteCount,
          rank: votesHidden ? null : c.rank,
          isTopTied: votesHidden ? false : c.isTopTied,
        })),
        winner: s.winner
          ? {
              id: s._id.toString(),
              contestantId: s.winner.contestantId.toString(),
              resolutionMethod: s.winner.resolutionMethod,
              overrideReason: s.winner.overrideReason,
              confirmedBy: s.winner.confirmedBy.toString(),
              confirmedAt: s.winner.confirmedAt.toISOString(),
            }
          : null,
      };
    }),
  });
};

export const confirmWinner: RequestHandler = async (req, res) => {
  const sessionOid = requireOid(req.params.sessionId, "session ID");
  const scopeOid = requireOid(req.params.scopeId, "scope ID");
  const parsed = confirmSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, "Invalid scope or contestant ID");
  }
  const session = await VotingSessionModel.findById(sessionOid).lean<IVotingSession | null>();
  if (!session) throw new HttpError(404, "Voting session not found");
  if (session.status !== "COMPLETED") {
    throw new HttpError(409, "Winners can only be confirmed after the voting session is COMPLETED");
  }
  const scope = await ResultScopeModel.findOne({ _id: scopeOid, sessionId: sessionOid }).lean<IResultScope | null>();
  if (!scope) throw new HttpError(404, "Result scope not found");
  if (scope.winner || scope.status !== "READY") {
    throw new HttpError(409, "Only a READY scope with a unique leader may be confirmed directly");
  }
  const top = scope.candidates.find((c) => c.rank === 1);
  if (!top || top.contestantId.toString() !== parsed.data.contestantId) {
    throw new HttpError(409, "Only the unique leader may be confirmed");
  }
  const now = new Date();
  const updated = await ResultScopeModel.findOneAndUpdate(
    { _id: scopeOid, sessionId: sessionOid, status: "READY", winner: null },
    {
      $set: {
        winner: {
          contestantId: top.contestantId,
          resolutionMethod: "DIRECT",
          overrideReason: null,
          confirmedBy: new mongoose.Types.ObjectId(req.mongoUser!.id),
          confirmedAt: now,
        },
        status: "CONFIRMED",
        updatedAt: now,
      },
    },
    { new: true },
  );
  if (!updated) {
    throw new HttpError(409, "Result scope is no longer ready for direct confirmation");
  }
  res.json({
    success: true,
    winner: {
      id: updated._id.toString(),
      contestantId: top.contestantId.toString(),
      resolutionMethod: "DIRECT",
    },
  });
};

export const overrideTieWinner: RequestHandler = async (req, res) => {
  const sessionOid = requireOid(req.params.sessionId, "session ID");
  const scopeOid = requireOid(req.params.scopeId, "scope ID");
  const parsed = overrideSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, "Provide valid IDs and a written reason of at least 10 characters");
  }
  const session = await VotingSessionModel.findById(sessionOid).lean<IVotingSession | null>();
  if (!session) throw new HttpError(404, "Voting session not found");
  if (session.status !== "COMPLETED") {
    throw new HttpError(409, "Ties can only be resolved after the voting session is COMPLETED");
  }
  const scope = await ResultScopeModel.findOne({ _id: scopeOid, sessionId: sessionOid }).lean<IResultScope | null>();
  if (!scope) throw new HttpError(404, "Result scope not found");
  if (scope.winner) {
    throw new HttpError(409, "Winner has already been confirmed for this scope");
  }
  const tiedLeaderIds = scope.candidates
    .filter((c) => c.isTopTied)
    .map((c) => c.contestantId.toString());
  const reason = assertValidTieOverride({
    actorRole: req.mongoUser!.role,
    scopeStatus: scope.status,
    selectedContestantId: parsed.data.contestantId,
    tiedLeaderIds,
    reason: parsed.data.reason,
  });

  const now = new Date();
  const selectedOid = new mongoose.Types.ObjectId(parsed.data.contestantId);
  const actorOid = new mongoose.Types.ObjectId(req.mongoUser!.id);
  const updated = await ResultScopeModel.findOneAndUpdate(
    { _id: scopeOid, sessionId: sessionOid, status: "TIED", winner: null },
    {
      $set: {
        winner: {
          contestantId: selectedOid,
          resolutionMethod: "ADMIN_TIE_OVERRIDE",
          overrideReason: reason,
          confirmedBy: actorOid,
          confirmedAt: now,
        },
        status: "CONFIRMED",
        updatedAt: now,
      },
    },
    { new: true },
  );
  if (!updated) {
    throw new HttpError(409, "Result scope is no longer tied or has already been confirmed");
  }

  let audit;
  try {
    audit = await TieOverrideAuditModel.create({
      scopeId: scope._id,
      sessionId: scope.sessionId,
      selectedContestantId: selectedOid,
      reason,
      originalVoteCounts: scope.candidates.map((c) => ({
        contestantId: c.contestantId,
        voteCount: c.voteCount,
      })),
      actorId: actorOid,
      createdAt: now,
    });
  } catch (error) {
    await ResultScopeModel.updateOne(
      { _id: scopeOid, "winner.confirmedAt": now, "winner.confirmedBy": actorOid },
      { $set: { winner: null, status: "TIED", updatedAt: new Date() } },
    ).catch(() => undefined);
    throw error;
  }

  res.json({
    success: true,
    winner: {
      id: updated._id.toString(),
      contestantId: parsed.data.contestantId,
      resolutionMethod: "ADMIN_TIE_OVERRIDE",
      auditId: audit._id.toString(),
    },
  });
};
