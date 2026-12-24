import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import {
  BallotModel,
  ContestantModel,
  MajorModel,
  ParticipationModel,
  ResultScopeModel,
  TieOverrideAuditModel,
  UserModel,
  VotingEventModel,
  VotingSessionModel,
  type IContestant,
  type IMajor,
} from "../models/index.js";
import { isMongoDuplicateError } from "../services/election-rules.service.js";
import { HttpError } from "../utils/http-error.js";

const majorCandidateSchema = z
  .object({
    name: z.string().trim().min(1, "Candidate name is required").max(255),
    bibNumber: z.string().trim().min(1, "Badge number is required").max(50),
  })
  .strict()
  .refine(
    (candidate) => candidate.bibNumber.replace(/^#/, "").trim().length > 0,
    "Badge number is required",
  );

const majorCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(255),
    code: z.string().trim().min(1).max(50),
    badgeStyle: z.enum(["gold", "navy", "emerald"]).optional(),
    kingCandidate: majorCandidateSchema.nullable().optional(),
    queenCandidate: majorCandidateSchema.nullable().optional(),
  })
  .strict();

const majorPatchSchema = majorCreateSchema.partial();

const majorStatusSchema = z
  .object({
    is_active: z.boolean({ message: "is_active must be a boolean" }),
  })
  .strict();

function normalizeBib(raw: string): string {
  return raw.replace(/^#/, "").trim();
}

function serializeMajor(
  major: IMajor,
  extra?: {
    registeredVoters?: number;
    king?: IContestant | null;
    queen?: IContestant | null;
  },
) {
  return {
    id: major._id.toString(),
    name: major.name,
    code: major.code,
    badgeStyle: major.badgeStyle,
    isActive: major.isActive,
    ...(extra?.registeredVoters !== undefined ? { registeredVoters: extra.registeredVoters } : {}),
    ...(extra?.king !== undefined
      ? {
          kingCandidate: extra.king
            ? { id: extra.king._id.toString(), name: extra.king.name, bibNumber: extra.king.bibNumber }
            : null,
        }
      : {}),
    ...(extra?.queen !== undefined
      ? {
          queenCandidate: extra.queen
            ? { id: extra.queen._id.toString(), name: extra.queen.name, bibNumber: extra.queen.bibNumber }
            : null,
        }
      : {}),
    createdAt: major.createdAt.toISOString(),
    updatedAt: major.updatedAt.toISOString(),
  };
}

async function assertBibAvailable(
  bibNumber: string,
  excludeContestantId: mongoose.Types.ObjectId | undefined,
  categoryLabel: "King" | "Queen",
) {
  const existing = await ContestantModel.findOne({
    bibNumber,
    ...(excludeContestantId ? { _id: { $ne: excludeContestantId } } : {}),
  })
    .select({ _id: 1 })
    .lean();
  if (existing) {
    throw new HttpError(409, `${categoryLabel} badge number #${bibNumber} is already in use`);
  }
}

async function assertCandidateCanBeCleared(
  contestantId: mongoose.Types.ObjectId,
  categoryLabel: "King" | "Queen",
) {
  const [inEvent, inSession, inBallot, inResultScope, inTieAudit] = await Promise.all([
    VotingEventModel.exists({
      $or: [{ candidateIds: contestantId }, { "importedCandidates.contestantId": contestantId }],
    }),
    VotingSessionModel.exists({ "candidateSnapshots.contestantId": contestantId }),
    BallotModel.exists({
      $or: [{ kingContestantId: contestantId }, { queenContestantId: contestantId }],
    }),
    ResultScopeModel.exists({
      $or: [
        { "candidates.contestantId": contestantId },
        { "winner.contestantId": contestantId },
      ],
    }),
    TieOverrideAuditModel.exists({
      $or: [
        { selectedContestantId: contestantId },
        { "originalVoteCounts.contestantId": contestantId },
      ],
    }),
  ]);
  if (inEvent || inSession || inBallot || inResultScope || inTieAudit) {
    throw new HttpError(
      409,
      `${categoryLabel} candidate is referenced by voting history and cannot be cleared`,
    );
  }
}

export const listActiveMajors: RequestHandler = async (_req, res) => {
  const majors = await MajorModel.find({ isActive: true }).sort({ code: 1 }).lean<IMajor[]>();
  res.json({
    success: true,
    majors: majors.map((m) => ({
      id: m._id.toString(),
      name: m.name,
      code: m.code,
      badgeStyle: m.badgeStyle,
    })),
  });
};

export const listManagedMajors: RequestHandler = async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  const filter: Record<string, unknown> = {};
  if (status === "active") filter.isActive = true;
  if (status === "inactive") filter.isActive = false;

  const majors = await MajorModel.find(filter).sort({ code: 1 }).lean<IMajor[]>();
  const filtered = search
    ? majors.filter((m) => m.name.toLowerCase().includes(search) || m.code.toLowerCase().includes(search))
    : majors;

  const [voterAgg, contestants] = await Promise.all([
    UserModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
      { $match: { role: "STUDENT", majorId: { $ne: null } } },
      { $group: { _id: "$majorId", count: { $sum: 1 } } },
    ]),
    ContestantModel.find().sort({ bibNumber: 1 }).lean<IContestant[]>(),
  ]);
  const voterCounts = new Map(voterAgg.map((v) => [v._id.toString(), v.count]));

  const rows = filtered.map((m) => {
    const id = m._id.toString();
    const king = contestants.find((c) => c.majorId.toString() === id && c.category === "KING") ?? null;
    const queen = contestants.find((c) => c.majorId.toString() === id && c.category === "QUEEN") ?? null;
    return {
      id,
      name: m.name,
      code: m.code,
      badgeStyle: m.badgeStyle,
      isActive: m.isActive,
      registeredVoters: voterCounts.get(id) ?? 0,
      kingCandidate: king ? { id: king._id.toString(), name: king.name, bibNumber: king.bibNumber } : null,
      queenCandidate: queen ? { id: queen._id.toString(), name: queen.name, bibNumber: queen.bibNumber } : null,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    };
  });

  res.json({
    success: true,
    majors: rows,
    pagination: { page: 1, pageSize: rows.length || 10, total: rows.length, totalPages: rows.length ? 1 : 0 },
  });
};

export const createMajor: RequestHandler = async (req, res) => {
  const parsed = majorCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid major details");
  }

  const normalizedCode = parsed.data.code.toUpperCase();
  const kingInput = parsed.data.kingCandidate
    ? { name: parsed.data.kingCandidate.name.trim(), bibNumber: normalizeBib(parsed.data.kingCandidate.bibNumber) }
    : null;
  const queenInput = parsed.data.queenCandidate
    ? { name: parsed.data.queenCandidate.name.trim(), bibNumber: normalizeBib(parsed.data.queenCandidate.bibNumber) }
    : null;

  if (kingInput && queenInput && kingInput.bibNumber === queenInput.bibNumber) {
    throw new HttpError(409, "King and Queen badge numbers must be different");
  }

  const existingCode = await MajorModel.exists({ code: normalizedCode });
  if (existingCode) throw new HttpError(409, "Major code already exists");
  if (kingInput) await assertBibAvailable(kingInput.bibNumber, undefined, "King");
  if (queenInput) await assertBibAvailable(queenInput.bibNumber, undefined, "Queen");

  let major: IMajor;
  try {
    const doc = await MajorModel.create({
      name: parsed.data.name,
      code: normalizedCode,
      badgeStyle: parsed.data.badgeStyle ?? "gold",
      isActive: true,
    });
    major = doc.toObject() as IMajor;
  } catch (error) {
    if (isMongoDuplicateError(error)) throw new HttpError(409, "Major code already exists");
    throw error;
  }

  const createdContestantIds: mongoose.Types.ObjectId[] = [];
  let kingDoc: IContestant | null = null;
  let queenDoc: IContestant | null = null;
  try {
    if (kingInput) {
      const created = await ContestantModel.create({
        majorId: major._id,
        category: "KING",
        name: kingInput.name,
        bibNumber: kingInput.bibNumber,
      });
      createdContestantIds.push(created._id);
      kingDoc = created.toObject() as IContestant;
    }
    if (queenInput) {
      const created = await ContestantModel.create({
        majorId: major._id,
        category: "QUEEN",
        name: queenInput.name,
        bibNumber: queenInput.bibNumber,
      });
      createdContestantIds.push(created._id);
      queenDoc = created.toObject() as IContestant;
    }
  } catch (error) {
    if (createdContestantIds.length > 0) {
      await ContestantModel.deleteMany({ _id: { $in: createdContestantIds } }).catch(() => undefined);
    }
    await MajorModel.findByIdAndDelete(major._id).catch(() => undefined);
    if (isMongoDuplicateError(error)) {
      throw new HttpError(409, "Badge number is already in use by another candidate");
    }
    throw error;
  }

  res.status(201).json({
    success: true,
    major: serializeMajor(major, { registeredVoters: 0, king: kingDoc, queen: queenDoc }),
  });
};

export const updateMajor: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, "Invalid major ID");
  const parsed = majorPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid major update payload");
  }

  const major = await MajorModel.findById(req.params.id);
  if (!major) throw new HttpError(404, "Major not found");

  const nextName = parsed.data.name ?? major.name;
  const nextCode = parsed.data.code !== undefined ? parsed.data.code.toUpperCase() : major.code;
  const nextBadgeStyle = parsed.data.badgeStyle ?? major.badgeStyle;
  const renamedOrRecoded = nextName !== major.name || nextCode !== major.code;

  if (nextCode !== major.code) {
    const codeTaken = await MajorModel.exists({ code: nextCode, _id: { $ne: major._id } });
    if (codeTaken) throw new HttpError(409, "Major code already exists");
  }

  if (renamedOrRecoded) {
    const activeSessionRef = await VotingSessionModel.exists({
      status: { $in: ["RUNNING", "PAUSED"] },
      "candidateSnapshots.majorId": major._id,
    });
    if (activeSessionRef) {
      throw new HttpError(
        409,
        "Cannot rename or change the code of a major while an active voting session references it",
      );
    }
  }

  const [existingKing, existingQueen] = await Promise.all([
    ContestantModel.findOne({ majorId: major._id, category: "KING" }),
    ContestantModel.findOne({ majorId: major._id, category: "QUEEN" }),
  ]);

  const kingInput =
    parsed.data.kingCandidate === undefined
      ? undefined
      : parsed.data.kingCandidate === null
        ? null
        : {
            name: parsed.data.kingCandidate.name.trim(),
            bibNumber: normalizeBib(parsed.data.kingCandidate.bibNumber),
          };
  const queenInput =
    parsed.data.queenCandidate === undefined
      ? undefined
      : parsed.data.queenCandidate === null
        ? null
        : {
            name: parsed.data.queenCandidate.name.trim(),
            bibNumber: normalizeBib(parsed.data.queenCandidate.bibNumber),
          };

  const finalKingBib =
    kingInput === undefined ? (existingKing?.bibNumber ?? null) : (kingInput?.bibNumber ?? null);
  const finalQueenBib =
    queenInput === undefined ? (existingQueen?.bibNumber ?? null) : (queenInput?.bibNumber ?? null);
  if (finalKingBib && finalQueenBib && finalKingBib === finalQueenBib) {
    throw new HttpError(409, "King and Queen badge numbers must be different");
  }

  if (kingInput) await assertBibAvailable(kingInput.bibNumber, existingKing?._id, "King");
  if (queenInput) await assertBibAvailable(queenInput.bibNumber, existingQueen?._id, "Queen");
  if (kingInput === null && existingKing) await assertCandidateCanBeCleared(existingKing._id, "King");
  if (queenInput === null && existingQueen) await assertCandidateCanBeCleared(existingQueen._id, "Queen");

  const prevMajor = { name: major.name, code: major.code, badgeStyle: major.badgeStyle };
  const prevKing = existingKing
    ? { _id: existingKing._id, name: existingKing.name, bibNumber: existingKing.bibNumber, majorId: existingKing.majorId, category: existingKing.category }
    : null;
  const prevQueen = existingQueen
    ? { _id: existingQueen._id, name: existingQueen.name, bibNumber: existingQueen.bibNumber, majorId: existingQueen.majorId, category: existingQueen.category }
    : null;

  major.name = nextName;
  major.code = nextCode;
  major.badgeStyle = nextBadgeStyle;
  try {
    await major.save();
  } catch (error) {
    if (isMongoDuplicateError(error)) throw new HttpError(409, "Major code already exists");
    throw error;
  }

  const createdContestantIds: mongoose.Types.ObjectId[] = [];
  const modifiedBackups: Array<{ _id: mongoose.Types.ObjectId; name: string; bibNumber: string }> = [];
  const deletedBackups: Array<{ _id: mongoose.Types.ObjectId; name: string; bibNumber: string; majorId: mongoose.Types.ObjectId; category: "KING" | "QUEEN" }> = [];
  let finalKingDoc: IContestant | null = existingKing ? (existingKing.toObject() as IContestant) : null;
  let finalQueenDoc: IContestant | null = existingQueen ? (existingQueen.toObject() as IContestant) : null;

  try {
    if (kingInput === null && existingKing) {
      await ContestantModel.findByIdAndDelete(existingKing._id);
      if (prevKing) deletedBackups.push(prevKing);
      finalKingDoc = null;
    } else if (kingInput) {
      if (existingKing) {
        existingKing.name = kingInput.name;
        existingKing.bibNumber = kingInput.bibNumber;
        await existingKing.save();
        if (prevKing) modifiedBackups.push({ _id: prevKing._id, name: prevKing.name, bibNumber: prevKing.bibNumber });
        finalKingDoc = existingKing.toObject() as IContestant;
      } else {
        const created = await ContestantModel.create({
          majorId: major._id,
          category: "KING",
          name: kingInput.name,
          bibNumber: kingInput.bibNumber,
        });
        createdContestantIds.push(created._id);
        finalKingDoc = created.toObject() as IContestant;
      }
    }

    if (queenInput === null && existingQueen) {
      await ContestantModel.findByIdAndDelete(existingQueen._id);
      if (prevQueen) deletedBackups.push(prevQueen);
      finalQueenDoc = null;
    } else if (queenInput) {
      if (existingQueen) {
        existingQueen.name = queenInput.name;
        existingQueen.bibNumber = queenInput.bibNumber;
        await existingQueen.save();
        if (prevQueen) modifiedBackups.push({ _id: prevQueen._id, name: prevQueen.name, bibNumber: prevQueen.bibNumber });
        finalQueenDoc = existingQueen.toObject() as IContestant;
      } else {
        const created = await ContestantModel.create({
          majorId: major._id,
          category: "QUEEN",
          name: queenInput.name,
          bibNumber: queenInput.bibNumber,
        });
        createdContestantIds.push(created._id);
        finalQueenDoc = created.toObject() as IContestant;
      }
    }
  } catch (error) {
    if (createdContestantIds.length > 0) {
      await ContestantModel.deleteMany({ _id: { $in: createdContestantIds } }).catch(() => undefined);
    }
    for (const backup of modifiedBackups) {
      await ContestantModel.updateOne(
        { _id: backup._id },
        { $set: { name: backup.name, bibNumber: backup.bibNumber } },
      ).catch(() => undefined);
    }
    for (const removed of deletedBackups) {
      await ContestantModel.create(removed).catch(() => undefined);
    }
    await MajorModel.updateOne({ _id: major._id }, { $set: prevMajor }).catch(() => undefined);
    if (isMongoDuplicateError(error)) {
      throw new HttpError(409, "Badge number is already in use by another candidate");
    }
    throw error;
  }

  if (renamedOrRecoded) {
    await VotingEventModel.updateMany(
      { status: "DRAFT", "importedCandidates.majorId": major._id },
      {
        $set: {
          "importedCandidates.$[elem].majorCode": major.code,
          "importedCandidates.$[elem].majorName": major.name,
        },
      },
      { arrayFilters: [{ "elem.majorId": major._id }] },
    );
  }

  const registeredVoters = await UserModel.countDocuments({ role: "STUDENT", majorId: major._id });
  res.json({
    success: true,
    major: serializeMajor(major.toObject() as IMajor, {
      registeredVoters,
      king: finalKingDoc,
      queen: finalQueenDoc,
    }),
  });
};

export const updateMajorStatus: RequestHandler = async (req, res) => {
  if (typeof req.params.id !== "string" || !mongoose.isValidObjectId(req.params.id)) {
    throw new HttpError(400, "Invalid major ID");
  }
  const parsed = majorStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "is_active must be a boolean");
  }
  const majorOid = new mongoose.Types.ObjectId(req.params.id);
  const isActive = parsed.data.is_active;

  if (!isActive) {
    const [activeSessionRef, pendingEvents] = await Promise.all([
      VotingSessionModel.exists({
        status: { $in: ["RUNNING", "PAUSED"] },
        "candidateSnapshots.majorId": majorOid,
      }),
      VotingEventModel.find(
        { "importedCandidates.majorId": majorOid },
        { _id: 1, status: 1 },
      ).lean(),
    ]);
    if (activeSessionRef) {
      throw new HttpError(
        409,
        "Cannot deactivate major while an active voting session references it",
      );
    }
    const draftEventRef = pendingEvents.some((ev) => ev.status === "DRAFT");
    if (draftEventRef) {
      throw new HttpError(
        409,
        "Cannot deactivate major while it is included in a DRAFT voting event",
      );
    }
    const nonDraftIds = pendingEvents.map((ev) => ev._id);
    if (nonDraftIds.length > 0) {
      const pendingSessionRef = await VotingSessionModel.exists({
        eventId: { $in: nonDraftIds },
        status: { $in: ["DRAFT", "READY", "RUNNING", "PAUSED"] },
      });
      if (pendingSessionRef) {
        throw new HttpError(
          409,
          "Cannot deactivate major while a voting session referencing its event is still open",
        );
      }
    }
  }

  const major = await MajorModel.findByIdAndUpdate(
    majorOid,
    { $set: { isActive } },
    { new: true },
  ).lean<IMajor | null>();
  if (!major) throw new HttpError(404, "Major not found");
  const [registeredVoters, king, queen] = await Promise.all([
    UserModel.countDocuments({ role: "STUDENT", majorId: majorOid }),
    ContestantModel.findOne({ majorId: majorOid, category: "KING" }).lean<IContestant | null>(),
    ContestantModel.findOne({ majorId: majorOid, category: "QUEEN" }).lean<IContestant | null>(),
  ]);
  res.json({
    success: true,
    major: serializeMajor(major, { registeredVoters, king, queen }),
  });
};

export const deleteMajor: RequestHandler = async (req, res) => {
  if (typeof req.params.id !== "string" || !mongoose.isValidObjectId(req.params.id)) {
    throw new HttpError(400, "Invalid major ID");
  }
  const majorOid = new mongoose.Types.ObjectId(req.params.id);
  const [
    usersRef,
    contestantsRef,
    eventsRef,
    sessionsRef,
    ballotsRef,
    participationsRef,
    resultScopesRef,
  ] = await Promise.all([
    UserModel.exists({ majorId: majorOid }),
    ContestantModel.exists({ majorId: majorOid }),
    VotingEventModel.exists({ "importedCandidates.majorId": majorOid }),
    VotingSessionModel.exists({ "candidateSnapshots.majorId": majorOid }),
    BallotModel.exists({
      $or: [
        { scopeMajorId: majorOid },
        { kingMajorId: majorOid },
        { queenMajorId: majorOid },
      ],
    }),
    ParticipationModel.exists({ voterMajorId: majorOid }),
    ResultScopeModel.exists({
      $or: [{ majorId: majorOid }, { "candidates.majorId": majorOid }],
    }),
  ]);
  if (
    usersRef ||
    contestantsRef ||
    eventsRef ||
    sessionsRef ||
    ballotsRef ||
    participationsRef ||
    resultScopesRef
  ) {
    throw new HttpError(
      409,
      "Major is referenced by voters, candidates, events, sessions, ballots, participation, or results and cannot be deleted",
    );
  }
  const removed = await MajorModel.findByIdAndDelete(majorOid);
  if (!removed) throw new HttpError(404, "Major not found");
  res.json({ success: true, deleted: true });
};
