import { extname } from "node:path";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import multer, { MulterError } from "multer";
import { z } from "zod";
import {
  ActivityLogModel,
  MajorModel,
  StudentRecordModel,
  type IMajor,
  type IStudentRecord,
} from "../models/index.js";
import { isMongoDuplicateError } from "../services/election-rules.service.js";
import { HttpError } from "../utils/http-error.js";
import {
  parseStudentRosterCsv,
  StudentRosterCsvValidationError,
  type StudentRosterRecordInput,
} from "../utils/student-roster.csv.js";

const ROSTER_BATCH_TTL_MS = 30 * 60_000;

interface RosterImportBatch {
  actorId: string;
  filename: string;
  createdAt: number;
  rows: StudentRosterRecordInput[];
}

const rosterImportBatches = new Map<string, RosterImportBatch>();

function pruneExpiredRosterBatches() {
  const cutoff = Date.now() - ROSTER_BATCH_TTL_MS;
  for (const [id, batch] of rosterImportBatches.entries()) {
    if (batch.createdAt < cutoff) rosterImportBatches.delete(id);
  }
}

export function storeStudentRosterImportBatch(input: Omit<RosterImportBatch, "createdAt">): string {
  pruneExpiredRosterBatches();
  const batchId = new mongoose.Types.ObjectId().toString();
  rosterImportBatches.set(batchId, { ...input, createdAt: Date.now() });
  return batchId;
}

export function getStudentRosterImportBatch(batchId: string, actorId: string): RosterImportBatch {
  pruneExpiredRosterBatches();
  if (!batchId || !batchId.trim()) {
    throw new HttpError(400, "Missing CSV import preview batchId");
  }
  const batch = rosterImportBatches.get(batchId);
  if (!batch || batch.actorId !== actorId) {
    throw new HttpError(404, "Student CSV preview expired or not found; re-upload the CSV");
  }
  if (batch.rows.length === 0) {
    throw new HttpError(400, "Student CSV preview has no valid rows to import");
  }
  return batch;
}

export function deleteStudentRosterImportBatch(batchId: string): void {
  rosterImportBatches.delete(batchId);
}

const rosterCsvMultipart = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
}).single("file");

export const uploadStudentRosterCsv: RequestHandler = (req, res, next) => {
  rosterCsvMultipart(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof MulterError && err.code === "LIMIT_FILE_SIZE") {
      return next(new HttpError(413, "Student CSV file must be 5 MB or smaller"));
    }
    next(new HttpError(400, "Upload a single CSV file in the file field"));
  });
};

const confirmSchema = z
  .object({
    batchId: z.string().trim().min(1, "Missing CSV import preview batchId"),
  })
  .strict();

const statusPatchSchema = z
  .object({
    status: z.enum(["ACTIVE", "DISABLED"]),
  })
  .strict();

export const previewStudentRosterImport: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a CSV file to preview");
  if (extname(file.originalname).toLowerCase() !== ".csv") {
    throw new HttpError(415, "Only .csv files are accepted");
  }

  const [allMajors, existingRecords] = await Promise.all([
    MajorModel.find().lean<IMajor[]>(),
    StudentRecordModel.find({}, { rollNumber: 1, email: 1 }).lean<
      Array<{ rollNumber: string; email: string | null }>
    >(),
  ]);

  const activeMajors = allMajors
    .filter((m) => m.isActive)
    .map((m) => ({ id: m._id.toString(), name: m.name, code: m.code }));
  const inactiveMajors = allMajors
    .filter((m) => !m.isActive)
    .map((m) => ({ id: m._id.toString(), name: m.name, code: m.code }));

  const existingRollNumbers = new Set(existingRecords.map((r) => r.rollNumber));
  const existingEmails = new Set(
    existingRecords.map((r) => r.email).filter((e): e is string => typeof e === "string" && e.length > 0),
  );

  let preview;
  try {
    preview = parseStudentRosterCsv(
      file.buffer,
      activeMajors,
      inactiveMajors,
      existingRollNumbers,
      existingEmails,
      file.originalname,
    );
  } catch (error) {
    if (error instanceof StudentRosterCsvValidationError) {
      throw new HttpError(400, error.message);
    }
    throw error;
  }

  const batchId =
    preview.normalizedRecords.length > 0
      ? storeStudentRosterImportBatch({
          actorId: req.mongoUser!.id,
          filename: preview.filename,
          rows: preview.normalizedRecords,
        })
      : "";

  const { normalizedRecords: _omit, ...publicPreview } = preview;
  void _omit;

  res.json({
    success: true,
    preview: {
      batchId,
      ...publicPreview,
    },
  });
};

export const confirmStudentRosterImport: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const parsed = confirmSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid import confirmation payload");
  }

  const batch = getStudentRosterImportBatch(parsed.data.batchId, req.mongoUser!.id);
  const actorOid = new mongoose.Types.ObjectId(req.mongoUser!.id);

  let importedCount = 0;
  let skippedDuplicates = 0;

  for (const row of batch.rows) {
    try {
      await StudentRecordModel.create({
        rollNumber: row.rollNumber,
        name: row.name,
        normalizedName: row.normalizedName,
        email: row.email,
        majorId: new mongoose.Types.ObjectId(row.majorId),
        majorCode: row.majorCode,
        majorName: row.majorName,
        yearLabel: row.yearLabel,
        status: "ACTIVE",
        sourceFilename: batch.filename,
        importedBy: actorOid,
        registeredUserId: null,
        registeredAt: null,
      });
      importedCount += 1;
    } catch (error) {
      if (isMongoDuplicateError(error)) {
        skippedDuplicates += 1;
        continue;
      }
      throw error;
    }
  }

  deleteStudentRosterImportBatch(parsed.data.batchId);

  await ActivityLogModel.create({
    kind: "STUDENT_ROSTER_IMPORTED",
    title: `Imported ${importedCount} student roster record${importedCount === 1 ? "" : "s"}`,
    subtitle: `${batch.filename} · ${skippedDuplicates} duplicate${skippedDuplicates === 1 ? "" : "s"} skipped`,
    sessionId: null,
    at: new Date(),
  });

  res.status(201).json({
    success: true,
    importedCount,
    skippedDuplicates,
    filename: batch.filename,
  });
};

export const listStudentRoster: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const majorId = typeof req.query.majorId === "string" ? req.query.majorId.trim() : "ALL";
  const registered = typeof req.query.registered === "string" ? req.query.registered.toUpperCase() : "ALL";
  const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "ALL";

  const records = await StudentRecordModel.find()
    .sort({ rollNumber: 1 })
    .lean<IStudentRecord[]>();

  const stats = {
    total: records.length,
    active: records.filter((r) => r.status === "ACTIVE").length,
    disabled: records.filter((r) => r.status === "DISABLED").length,
    registered: records.filter((r) => r.registeredUserId !== null).length,
    unregistered: records.filter((r) => r.registeredUserId === null).length,
  };

  const rows = records
    .filter((r) => {
      if (majorId !== "ALL" && r.majorId.toString() !== majorId) return false;
      if (registered === "REGISTERED" && r.registeredUserId === null) return false;
      if (registered === "UNREGISTERED" && r.registeredUserId !== null) return false;
      if (status !== "ALL" && r.status !== status) return false;
      if (search) {
        const haystacks = [r.rollNumber, r.name, r.email ?? "", r.majorCode, r.majorName];
        if (!haystacks.some((h) => h.toLowerCase().includes(search))) return false;
      }
      return true;
    })
    .map((r) => ({
      id: r._id.toString(),
      rollNumber: r.rollNumber,
      name: r.name,
      email: r.email,
      majorId: r.majorId.toString(),
      majorCode: r.majorCode,
      majorName: r.majorName,
      yearLabel: r.yearLabel,
      status: r.status,
      sourceFilename: r.sourceFilename,
      isRegistered: r.registeredUserId !== null,
      registeredUserId: r.registeredUserId ? r.registeredUserId.toString() : null,
      registeredAt: r.registeredAt ? r.registeredAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    }));

  res.json({
    success: true,
    students: rows,
    stats,
  });
};

export const updateStudentRosterStatus: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (typeof req.params.id !== "string" || !mongoose.isValidObjectId(req.params.id)) {
    throw new HttpError(400, "Invalid student record ID");
  }
  const parsed = statusPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, "Status must be ACTIVE or DISABLED");
  }
  const updated = await StudentRecordModel.findByIdAndUpdate(
    req.params.id,
    { $set: { status: parsed.data.status } },
    { new: true },
  ).lean<IStudentRecord | null>();
  if (!updated) throw new HttpError(404, "Student roster record not found");

  res.json({
    success: true,
    student: {
      id: updated._id.toString(),
      rollNumber: updated.rollNumber,
      status: updated.status,
    },
  });
};

export const deleteStudentRosterRecord: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (typeof req.params.id !== "string" || !mongoose.isValidObjectId(req.params.id)) {
    throw new HttpError(400, "Invalid student record ID");
  }
  const existing = await StudentRecordModel.findById(req.params.id).lean<IStudentRecord | null>();
  if (!existing) throw new HttpError(404, "Student roster record not found");
  if (existing.registeredUserId !== null) {
    throw new HttpError(
      409,
      "This student record is already linked to a registered account and cannot be deleted",
    );
  }
  await StudentRecordModel.findByIdAndDelete(existing._id);
  res.json({ success: true, deleted: true });
};
