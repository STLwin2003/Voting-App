import mongoose from "mongoose";
import { z } from "zod";
import {
  BallotModel,
  ElectionControlModel,
  MajorModel,
  ResultScopeModel,
  VotingSessionModel,
  type ICandidateSnapshot,
  type IElectionControl,
  type IMajor,
  type IMajorCsvFileMeta,
  type IVotingSession,
} from "../models/index.js";
import type {
  MajorCategoryStatSummary,
  MajorEventCandidateRecord,
} from "../utils/contestants.csv.js";
import { HttpError } from "../utils/http-error.js";
import { rankCandidates } from "./election-rules.service.js";

export const wholeCandidateInputSchema = z
  .object({
    name: z.string().trim().min(1, "Candidate name is required").max(255),
    bibNumber: z.string().trim().min(1, "Contestant number is required").max(50),
  })
  .strict();

export const wholeMajorEntrySchema = z
  .object({
    majorId: z.string().trim().min(1, "Select a major"),
    king: wholeCandidateInputSchema,
    queen: wholeCandidateInputSchema,
  })
  .strict();

export type WholeMajorEntryInput = z.infer<typeof wholeMajorEntrySchema>;

export function buildWholeMajorSnapshotsFromMap(
  entries: WholeMajorEntryInput[],
  majorMap: Map<string, { _id: mongoose.Types.ObjectId; code: string; name: string; isActive: boolean }>,
): ICandidateSnapshot[] {
  if (entries.length === 0) {
    throw new HttpError(400, "The Whole events require at least one major with its King and Queen data");
  }
  const seenMajors = new Set<string>();
  const seenKingBibs = new Set<string>();
  const seenQueenBibs = new Set<string>();
  const snapshots: ICandidateSnapshot[] = [];

  for (const entry of entries) {
    const major = majorMap.get(entry.majorId);
    if (!major || !major.isActive) {
      throw new HttpError(400, "Every entry in a The Whole event must reference an active major");
    }
    if (seenMajors.has(entry.majorId)) {
      throw new HttpError(400, `Major ${major.code} is listed more than once`);
    }
    seenMajors.add(entry.majorId);

    const kingBib = entry.king.bibNumber.replace(/^#/, "").trim();
    const queenBib = entry.queen.bibNumber.replace(/^#/, "").trim();
    if (!kingBib || !queenBib) {
      throw new HttpError(400, `King and Queen contestant numbers are required for ${major.code}`);
    }
    if (seenKingBibs.has(kingBib.toLowerCase())) {
      throw new HttpError(400, `Duplicate King contestant number #${kingBib} in this event`);
    }
    if (seenQueenBibs.has(queenBib.toLowerCase())) {
      throw new HttpError(400, `Duplicate Queen contestant number #${queenBib} in this event`);
    }
    seenKingBibs.add(kingBib.toLowerCase());
    seenQueenBibs.add(queenBib.toLowerCase());

    snapshots.push(
      {
        contestantId: new mongoose.Types.ObjectId(),
        bibNumber: kingBib,
        rollNumber: null,
        name: entry.king.name.trim(),
        majorId: major._id,
        majorCode: major.code,
        majorName: major.name,
        category: "KING",
      },
      {
        contestantId: new mongoose.Types.ObjectId(),
        bibNumber: queenBib,
        rollNumber: null,
        name: entry.queen.name.trim(),
        majorId: major._id,
        majorCode: major.code,
        majorName: major.name,
        category: "QUEEN",
      },
    );
  }
  return snapshots;
}

export async function resolveWholeMajorEntries(
  entries: WholeMajorEntryInput[],
): Promise<ICandidateSnapshot[]> {
  for (const entry of entries) {
    if (!mongoose.isValidObjectId(entry.majorId)) {
      throw new HttpError(400, "Invalid major ID in event entries");
    }
  }
  const majors = await MajorModel.find({
    _id: { $in: [...new Set(entries.map((e) => e.majorId))] },
  }).lean<IMajor[]>();
  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
  return buildWholeMajorSnapshotsFromMap(entries, majorMap);
}

const MAJOR_BATCH_TTL_MS = 30 * 60_000;
const majorEventImportBatches = new Map<
  string,
  {
    actorId: string;
    category: "KING" | "QUEEN";
    createdAt: number;
    rows: MajorEventCandidateRecord[];
  }
>();

function pruneExpiredMajorBatches() {
  const cutoff = Date.now() - MAJOR_BATCH_TTL_MS;
  for (const [id, batch] of majorEventImportBatches.entries()) {
    if (batch.createdAt < cutoff) majorEventImportBatches.delete(id);
  }
}

export function storeMajorImportBatch(input: {
  actorId: string;
  category: "KING" | "QUEEN";
  rows: MajorEventCandidateRecord[];
}): string {
  pruneExpiredMajorBatches();
  const batchId = new mongoose.Types.ObjectId().toString();
  majorEventImportBatches.set(batchId, {
    actorId: input.actorId,
    category: input.category,
    createdAt: Date.now(),
    rows: input.rows,
  });
  return batchId;
}

export function getMajorImportBatchById(batchId: string, actorId: string) {
  pruneExpiredMajorBatches();
  if (!batchId || !batchId.trim()) {
    throw new HttpError(400, "Missing CSV import preview batchId");
  }
  const batch = majorEventImportBatches.get(batchId);
  if (!batch || batch.actorId !== actorId) {
    throw new HttpError(404, "CSV import preview expired or not found");
  }
  if (batch.rows.length === 0) {
    throw new HttpError(400, "CSV preview has no valid rows to import");
  }
  return batch;
}

export function takeMajorImportBatch(
  batchId: string | undefined,
  actorId: string,
  expectedCategory: "KING" | "QUEEN",
): MajorEventCandidateRecord[] {
  pruneExpiredMajorBatches();
  if (!batchId) {
    throw new HttpError(
      400,
      `Missing ${expectedCategory === "KING" ? "King" : "Queen"} CSV import preview`,
    );
  }
  const batch = majorEventImportBatches.get(batchId);
  if (!batch || batch.actorId !== actorId) {
    throw new HttpError(
      404,
      `${expectedCategory === "KING" ? "King" : "Queen"} CSV preview expired or not found; re-upload the CSV`,
    );
  }
  if (batch.category !== expectedCategory) {
    throw new HttpError(
      400,
      `Selected CSV batch belongs to ${batch.category}, not ${expectedCategory}`,
    );
  }
  if (batch.rows.length === 0) {
    throw new HttpError(
      400,
      `${expectedCategory === "KING" ? "King" : "Queen"} CSV has no valid rows to import`,
    );
  }
  return batch.rows;
}

export function deleteMajorImportBatch(batchId: string): void {
  majorEventImportBatches.delete(batchId);
}

export function toCandidateSnapshots(rows: MajorEventCandidateRecord[]): ICandidateSnapshot[] {
  return rows.map((r) => ({
    contestantId: new mongoose.Types.ObjectId(),
    bibNumber: r.bibNumber,
    rollNumber: r.rollNumber,
    name: r.name,
    majorId: new mongoose.Types.ObjectId(r.majorId),
    majorCode: r.majorCode,
    majorName: r.majorName,
    category: r.category,
  }));
}

export function assertNoCrossCategoryRollCollision(
  kings: ICandidateSnapshot[],
  queens: ICandidateSnapshot[],
) {
  const kingRolls = new Set(
    kings.map((c) => c.rollNumber?.trim().toUpperCase()).filter((v): v is string => Boolean(v)),
  );
  for (const q of queens) {
    const roll = q.rollNumber?.trim().toUpperCase();
    if (roll && kingRolls.has(roll)) {
      throw new HttpError(
        409,
        `Roll No. "${roll}" appears in both King and Queen CSV imports`,
      );
    }
  }
}

export interface MajorCategoryImportBatch {
  actorId: string;
  filename: string;
  boyCount: number;
  girlCount: number;
  majorStats: MajorCategoryStatSummary[];
  createdAt: number;
  rows: MajorEventCandidateRecord[];
}

const majorCategoryImportBatches = new Map<string, MajorCategoryImportBatch>();

function pruneExpiredCategoryBatches() {
  const cutoff = Date.now() - MAJOR_BATCH_TTL_MS;
  for (const [id, batch] of majorCategoryImportBatches.entries()) {
    if (batch.createdAt < cutoff) majorCategoryImportBatches.delete(id);
  }
}

export function storeMajorCategoryImportBatch(
  input: Omit<MajorCategoryImportBatch, "createdAt">,
): string {
  pruneExpiredCategoryBatches();
  const batchId = new mongoose.Types.ObjectId().toString();
  majorCategoryImportBatches.set(batchId, {
    ...input,
    createdAt: Date.now(),
  });
  return batchId;
}

export function getMajorCategoryImportBatchById(
  batchId: string,
  actorId: string,
): MajorCategoryImportBatch {
  pruneExpiredCategoryBatches();
  if (!batchId || !batchId.trim()) {
    throw new HttpError(400, "Missing CSV import preview batchId");
  }
  const batch = majorCategoryImportBatches.get(batchId);
  if (!batch || batch.actorId !== actorId) {
    throw new HttpError(404, "CSV import preview expired or not found; re-upload the CSV");
  }
  if (batch.rows.length === 0) {
    throw new HttpError(400, "CSV preview has no valid rows to import");
  }
  return batch;
}

export function deleteMajorCategoryImportBatch(batchId: string): void {
  majorCategoryImportBatches.delete(batchId);
}

export function assertMajorMinimumCandidates(
  candidates: ICandidateSnapshot[],
  statusCode = 400,
): void {
  if (candidates.length === 0) {
    throw new HttpError(
      statusCode,
      "Upload at least one CSV file containing valid candidates",
    );
  }
}

export function mergeMajorCsvCandidates(
  existing: ICandidateSnapshot[],
  batches: Array<{ rows: MajorEventCandidateRecord[] }>,
): ICandidateSnapshot[] {
  let merged = [...existing];
  for (const batch of batches) {
    const replacedMajorIds = new Set(batch.rows.map((r) => r.majorId));
    const kept = merged.filter((c) => !replacedMajorIds.has(c.majorId.toString()));
    merged = [...kept, ...toCandidateSnapshots(batch.rows)];
  }

  const seenRolls = new Map<string, string>();
  for (const c of merged) {
    const roll = c.rollNumber?.trim().toUpperCase();
    if (!roll) continue;
    const prev = seenRolls.get(roll);
    if (prev) {
      throw new HttpError(
        409,
        `Roll No. "${roll}" is duplicated across ${prev} and ${c.majorCode}`,
      );
    }
    seenRolls.set(roll, c.majorCode || c.majorName);
  }
  return merged;
}

export interface MajorCsvStat {
  majorId: string;
  majorCode: string;
  majorName: string;
  boyCount: number;
  girlCount: number;
  filename: string | null;
  uploadedAt: string | null;
  meetsMinimum: boolean;
}

export function buildMajorCsvStats(
  imported: ICandidateSnapshot[],
  csvFilesByMajor: IMajorCsvFileMeta[] = [],
): MajorCsvStat[] {
  const metaMap = new Map(csvFilesByMajor.map((m) => [m.majorId.toString(), m]));
  const grouped = new Map<string, MajorCsvStat>();
  for (const c of imported) {
    const id = c.majorId.toString();
    const meta = metaMap.get(id);
    const entry = grouped.get(id) ?? {
      majorId: id,
      majorCode: c.majorCode || meta?.majorCode || "—",
      majorName: c.majorName || c.majorCode || "Unknown",
      boyCount: 0,
      girlCount: 0,
      filename: meta?.filename ?? null,
      uploadedAt: meta?.uploadedAt ? new Date(meta.uploadedAt).toISOString() : null,
      meetsMinimum: true,
    };
    if (c.category === "KING") entry.boyCount += 1;
    else entry.girlCount += 1;
    entry.meetsMinimum = true;
    grouped.set(id, entry);
  }
  return [...grouped.values()].sort((a, b) => a.majorCode.localeCompare(b.majorCode));
}

export async function getOrCreateControl(): Promise<IElectionControl> {
  const existing = await ElectionControlModel.findById("singleton").lean<IElectionControl | null>();
  if (existing) return existing;
  return ElectionControlModel.findOneAndUpdate(
    { _id: "singleton" },
    { $setOnInsert: { _id: "singleton" } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean<IElectionControl>();
}

export async function aggregateSessionBallotCounts(sessionId: mongoose.Types.ObjectId): Promise<{
  totalBallots: number;
  votesByCandidate: Map<string, number>;
  votesByMajor: Map<string, number>;
}> {
  type CountBucket = { _id: mongoose.Types.ObjectId; count: number };
  type FacetResult = {
    total: Array<{ count: number }>;
    kingByCandidate: CountBucket[];
    queenByCandidate: CountBucket[];
    kingByMajor: CountBucket[];
    queenByMajor: CountBucket[];
  };
  const [result] = await BallotModel.aggregate<FacetResult>([
    { $match: { sessionId } },
    {
      $facet: {
        total: [{ $count: "count" }],
        kingByCandidate: [{ $group: { _id: "$kingContestantId", count: { $sum: 1 } } }],
        queenByCandidate: [{ $group: { _id: "$queenContestantId", count: { $sum: 1 } } }],
        kingByMajor: [{ $group: { _id: "$kingMajorId", count: { $sum: 1 } } }],
        queenByMajor: [{ $group: { _id: "$queenMajorId", count: { $sum: 1 } } }],
      },
    },
  ]);

  const votesByCandidate = new Map<string, number>();
  const votesByMajor = new Map<string, number>();
  if (result) {
    for (const row of [...result.kingByCandidate, ...result.queenByCandidate]) {
      const id = row._id.toString();
      votesByCandidate.set(id, (votesByCandidate.get(id) ?? 0) + row.count);
    }
    for (const row of [...result.kingByMajor, ...result.queenByMajor]) {
      const id = row._id.toString();
      votesByMajor.set(id, (votesByMajor.get(id) ?? 0) + row.count);
    }
  }
  return {
    totalBallots: result?.total[0]?.count ?? 0,
    votesByCandidate,
    votesByMajor,
  };
}

export async function refreshSessionResults(sessionId: string): Promise<number> {
  const session = await VotingSessionModel.findById(sessionId).lean<IVotingSession | null>();
  if (!session) throw new HttpError(404, "Voting session not found");

  const { votesByCandidate: counts } = await aggregateSessionBallotCounts(session._id);

  const groups = new Map<
    string,
    {
      majorId: mongoose.Types.ObjectId | null;
      majorName: string | null;
      category: "KING" | "QUEEN";
      items: ICandidateSnapshot[];
    }
  >();
  for (const snap of session.candidateSnapshots) {
    const scopeMajorId = session.electionMode === "BY_MAJOR" ? snap.majorId : null;
    const scopeMajorName = session.electionMode === "BY_MAJOR" ? snap.majorName : null;
    const key = `${scopeMajorId?.toString() ?? "WHOLE"}:${snap.category}`;
    const grp = groups.get(key) ?? {
      majorId: scopeMajorId,
      majorName: scopeMajorName,
      category: snap.category,
      items: [],
    };
    grp.items.push(snap);
    groups.set(key, grp);
  }

  for (const grp of groups.values()) {
    const existing = await ResultScopeModel.findOne({
      sessionId: session._id,
      majorId: grp.majorId,
      category: grp.category,
    });
    if (existing?.status === "CONFIRMED") continue;

    const ranked = rankCandidates(
      grp.items.map((i) => ({
        contestantId: i.contestantId.toString(),
        bibNumber: i.bibNumber,
        voteCount: counts.get(i.contestantId.toString()) ?? 0,
      })),
    );
    const snapMap = new Map(grp.items.map((i) => [i.contestantId.toString(), i]));
    const candidates = ranked.ranked.map((r) => {
      const s = snapMap.get(r.contestantId)!;
      return {
        contestantId: s.contestantId,
        bibNumber: s.bibNumber,
        name: s.name,
        majorId: s.majorId,
        majorName: s.majorName,
        voteCount: r.voteCount,
        rank: r.rank,
        isTopTied: r.isTopTied,
      };
    });

    if (existing) {
      existing.status = ranked.status;
      existing.candidates = candidates;
      existing.updatedAt = new Date();
      await existing.save();
    } else {
      await ResultScopeModel.create({
        sessionId: session._id,
        majorId: grp.majorId,
        majorName: grp.majorName,
        category: grp.category,
        status: ranked.status,
        candidates,
        winner: null,
        updatedAt: new Date(),
      });
    }
  }

  return groups.size;
}
