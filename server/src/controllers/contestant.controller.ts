import { extname } from "node:path";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import multer, { MulterError } from "multer";
import { z } from "zod";
import {
  BallotModel,
  ContestantModel,
  MajorModel,
  VotingEventModel,
  VotingSessionModel,
  type IContestant,
  type IMajor,
} from "../models/index.js";
import { isMongoDuplicateError } from "../services/election-rules.service.js";
import {
  ContestantCsvValidationError,
  finalizeContestantPreview,
  parseContestantCsv,
} from "../utils/contestants.csv.js";
import { HttpError } from "../utils/http-error.js";

const contestantCreateSchema = z
  .object({
    bibNumber: z.string().trim().min(1).max(50),
    name: z.string().trim().min(1).max(255),
    majorId: z.string().trim().min(1),
    category: z.enum(["KING", "QUEEN"]),
  })
  .strict();

const contestantPatchSchema = contestantCreateSchema.partial();

const multipartUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 },
}).single("file");

export const uploadContestantCsv: RequestHandler = (req, res, next) => {
  multipartUpload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof MulterError && err.code === "LIMIT_FILE_SIZE") {
      return next(new HttpError(413, "CSV file must be 2 MB or smaller"));
    }
    next(new HttpError(400, "Upload a single CSV file in the file field"));
  });
};

const importBatches = new Map<
  string,
  { actorId: string; rows: Array<{ bibNumber: string; name: string; majorId: string; category: "KING" | "QUEEN" }> }
>();

export const listContestants: RequestHandler = async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const cat = req.query.category === "KING" || req.query.category === "QUEEN" ? req.query.category : undefined;
  const rawPage = Number(req.query.page ?? 1);
  const rawPageSize = Number(req.query.page_size ?? 20);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const pageSize = Number.isInteger(rawPageSize) && rawPageSize > 0 ? Math.min(rawPageSize, 100) : 20;
  const filter: Record<string, unknown> = {};
  if (cat) filter.category = cat;

  const [contestants, majors] = await Promise.all([
    ContestantModel.find(filter).sort({ bibNumber: 1 }).lean<IContestant[]>(),
    MajorModel.find().lean<IMajor[]>(),
  ]);
  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
  const rows = contestants
    .map((c) => {
      const major = majorMap.get(c.majorId.toString());
      return {
        id: c._id.toString(),
        bibNumber: c.bibNumber,
        name: c.name,
        majorId: c.majorId.toString(),
        majorName: major?.code ?? major?.name ?? "Unknown",
        category: c.category,
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      };
    })
    .filter((r) => !search || r.name.toLowerCase().includes(search) || r.bibNumber.toLowerCase().includes(search));

  const total = rows.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;

  res.json({
    success: true,
    contestants: rows.slice(start, start + pageSize),
    pagination: { page, pageSize, total, totalPages },
  });
};

export const createContestant: RequestHandler = async (req, res) => {
  const parsed = contestantCreateSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid contestant details");
  if (!mongoose.isValidObjectId(parsed.data.majorId)) throw new HttpError(400, "Invalid major ID");
  const major = await MajorModel.findOne({ _id: parsed.data.majorId, isActive: true }).lean<IMajor | null>();
  if (!major) throw new HttpError(400, "Selected major is not active");

  try {
    const doc = await ContestantModel.create({
      bibNumber: parsed.data.bibNumber.replace(/^#/, "").trim(),
      name: parsed.data.name,
      majorId: major._id,
      category: parsed.data.category,
    });
    res.status(201).json({
      success: true,
      contestant: {
        id: doc._id.toString(),
        bibNumber: doc.bibNumber,
        name: doc.name,
        majorId: major._id.toString(),
        majorName: major.code,
        category: doc.category,
        createdAt: doc.createdAt.toISOString(),
        updatedAt: doc.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    if (isMongoDuplicateError(error)) throw new HttpError(409, "Bib Number already exists");
    throw error;
  }
};

export const updateContestant: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, "Invalid contestant ID");
  const parsed = contestantPatchSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid contestant update payload");
  const doc = await ContestantModel.findById(req.params.id);
  if (!doc) throw new HttpError(404, "Contestant not found");

  if (parsed.data.bibNumber !== undefined) doc.bibNumber = parsed.data.bibNumber.replace(/^#/, "").trim();
  if (parsed.data.name !== undefined) doc.name = parsed.data.name;
  if (parsed.data.category !== undefined) doc.category = parsed.data.category;
  if (parsed.data.majorId !== undefined) {
    if (!mongoose.isValidObjectId(parsed.data.majorId)) throw new HttpError(400, "Invalid major ID");
    const major = await MajorModel.findById(parsed.data.majorId).lean<IMajor | null>();
    if (!major || !major.isActive) throw new HttpError(400, "Selected major is not active");
    doc.majorId = major._id;
  }
  try {
    await doc.save();
  } catch (error) {
    if (isMongoDuplicateError(error)) throw new HttpError(409, "Bib Number already exists");
    throw error;
  }
  const major = await MajorModel.findById(doc.majorId).lean<IMajor | null>();
  res.json({
    success: true,
    contestant: {
      id: doc._id.toString(),
      bibNumber: doc.bibNumber,
      name: doc.name,
      majorId: doc.majorId.toString(),
      majorName: major?.code ?? "Unknown",
      category: doc.category,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    },
  });
};

export const deleteContestant: RequestHandler = async (req, res) => {
  if (typeof req.params.id !== "string" || !mongoose.isValidObjectId(req.params.id)) {
    throw new HttpError(400, "Invalid contestant ID");
  }
  const oid = new mongoose.Types.ObjectId(req.params.id);
  const [inEvent, inSnapshot, inBallot] = await Promise.all([
    VotingEventModel.exists({ candidateIds: oid }),
    VotingSessionModel.exists({ "candidateSnapshots.contestantId": oid }),
    BallotModel.exists({ $or: [{ kingContestantId: oid }, { queenContestantId: oid }] }),
  ]);
  if (inEvent || inSnapshot || inBallot) {
    throw new HttpError(
      409,
      "Contestant is referenced by voting events, snapshots, or ballots and cannot be deleted",
    );
  }
  const deleted = await ContestantModel.findByIdAndDelete(oid);
  if (!deleted) throw new HttpError(404, "Contestant not found");
  res.json({ success: true, deleted: true });
};

export const previewContestantImport: RequestHandler = async (req, res) => {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a CSV file to preview");
  if (extname(file.originalname).toLowerCase() !== ".csv") {
    throw new HttpError(415, "Only .csv files are accepted");
  }
  const [majors, existingContestants] = await Promise.all([
    MajorModel.find({ isActive: true }).lean<IMajor[]>(),
    ContestantModel.find({}, { bibNumber: 1 }).lean<Array<{ bibNumber: string }>>(),
  ]);
  let parsed;
  try {
    parsed = parseContestantCsv(
      file.buffer,
      majors.map((m) => ({ id: m._id.toString(), name: m.name, code: m.code })),
    );
  } catch (error) {
    if (error instanceof ContestantCsvValidationError) throw new HttpError(400, error.message);
    throw error;
  }

  const existingBibs = new Set(existingContestants.map((c) => c.bibNumber));
  const preview = finalizeContestantPreview(parsed, existingBibs);
  const batchId = new mongoose.Types.ObjectId().toString();
  importBatches.set(batchId, {
    actorId: req.mongoUser!.id,
    rows: preview.normalizedRecords,
  });

  res.json({
    success: true,
    preview: { batchId, ...preview },
  });
};

export const confirmContestantImport: RequestHandler = async (req, res) => {
  const batchId = typeof req.body?.batchId === "string" ? req.body.batchId : "";
  const batch = importBatches.get(batchId);
  if (!batch || batch.actorId !== req.mongoUser!.id) {
    throw new HttpError(404, "Import preview batch expired or not found");
  }
  importBatches.delete(batchId);
  let importedCount = 0;
  for (const r of batch.rows) {
    try {
      await ContestantModel.create({
        bibNumber: r.bibNumber,
        name: r.name,
        majorId: new mongoose.Types.ObjectId(r.majorId),
        category: r.category,
      });
      importedCount += 1;
    } catch {
      // skip duplicate raced row
    }
  }
  res.json({ success: true, importedCount });
};
