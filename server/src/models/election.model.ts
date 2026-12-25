import { Schema, Types, type Model } from "mongoose";
import type { ContestantCategory } from "./contestant.model.js";
import { getOrCreateModel } from "./model-helper.js";

export type ElectionMode = "BY_MAJOR" | "WHOLE";
export type EventStatus = "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";
export type SessionStatus = "DRAFT" | "READY" | "RUNNING" | "PAUSED" | "COMPLETED" | "CANCELLED";
export type SessionInputType = "MAJOR_SELECTION" | "CANDIDATE_LIST";

export interface ICandidateSnapshot {
  contestantId: Types.ObjectId;
  bibNumber: string;
  rollNumber?: string | null;
  name: string;
  majorId: Types.ObjectId;
  majorCode: string;
  majorName: string;
  category: ContestantCategory;
}

const candidateSnapshotSchema = new Schema<ICandidateSnapshot>(
  {
    contestantId: { type: Schema.Types.ObjectId, required: true },
    bibNumber: { type: String, required: true },
    rollNumber: { type: String, default: null },
    name: { type: String, required: true },
    majorId: { type: Schema.Types.ObjectId, required: true },
    majorCode: { type: String, required: true },
    majorName: { type: String, required: true },
    category: { type: String, enum: ["KING", "QUEEN"], required: true },
  },
  { _id: false },
);

export interface IMajorCsvFileMeta {
  majorId: Types.ObjectId;
  majorCode: string;
  filename: string;
  boyCount: number;
  girlCount: number;
  uploadedAt: Date;
}

const majorCsvFileMetaSchema = new Schema<IMajorCsvFileMeta>(
  {
    majorId: { type: Schema.Types.ObjectId, required: true },
    majorCode: { type: String, required: true },
    filename: { type: String, required: true, maxlength: 255 },
    boyCount: { type: Number, required: true, min: 0 },
    girlCount: { type: Number, required: true, min: 0 },
    uploadedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

export interface IVotingEvent {
  _id: Types.ObjectId;
  name: string;
  description: string | null;
  electionMode: ElectionMode;
  sessionInputType: SessionInputType;
  kingTitle?: string | null;
  queenTitle?: string | null;
  staffDepartment?: string | null;
  kingMinBib: number | null;
  kingMaxBib: number | null;
  queenMinBib: number | null;
  queenMaxBib: number | null;
  defaultDurationSeconds: number;
  startDate?: Date | null;
  endDate?: Date | null;
  currentRound: number;
  status: EventStatus;
  candidateIds: Types.ObjectId[];
  importedCandidates: ICandidateSnapshot[];
  csvFilesByMajor: IMajorCsvFileMeta[];
  createdAt: Date;
  updatedAt: Date;
}

const votingEventSchema = new Schema<IVotingEvent>(
  {
    name: { type: String, required: true, trim: true, maxlength: 255 },
    description: { type: String, default: null, maxlength: 10_000 },
    electionMode: { type: String, enum: ["BY_MAJOR", "WHOLE"], required: true, index: true },
    sessionInputType: {
      type: String,
      enum: ["MAJOR_SELECTION", "CANDIDATE_LIST"],
      default: "CANDIDATE_LIST",
    },
    kingTitle: { type: String, default: null, trim: true, maxlength: 100 },
    queenTitle: { type: String, default: null, trim: true, maxlength: 100 },
    staffDepartment: { type: String, default: null, trim: true, maxlength: 255 },
    kingMinBib: { type: Number, default: 1 },
    kingMaxBib: { type: Number, default: 20 },
    queenMinBib: { type: Number, default: 1 },
    queenMaxBib: { type: Number, default: 20 },
    defaultDurationSeconds: { type: Number, required: true, min: 60, max: 43_200, default: 7200 },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    currentRound: { type: Number, required: true, min: 1, default: 1 },
    status: { type: String, enum: ["DRAFT", "ACTIVE", "COMPLETED", "ARCHIVED"], default: "DRAFT", index: true },
    candidateIds: [{ type: Schema.Types.ObjectId, ref: "Contestant" }],
    importedCandidates: { type: [candidateSnapshotSchema], default: [] },
    csvFilesByMajor: { type: [majorCsvFileMetaSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);
votingEventSchema.index({ status: 1, endDate: 1 });

export interface IVotingSession {
  _id: Types.ObjectId;
  eventId: Types.ObjectId;
  roundNumber: number;
  name: string;
  electionMode: ElectionMode;
  status: SessionStatus;
  durationSeconds: number;
  startedAt: Date | null;
  pausedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  deadlineAt: Date | null;
  remainingMs: number | null;
  archivedFromSessionId: Types.ObjectId | null;
  candidateSnapshots: ICandidateSnapshot[];
  createdAt: Date;
  updatedAt: Date;
}

const votingSessionSchema = new Schema<IVotingSession>(
  {
    eventId: { type: Schema.Types.ObjectId, ref: "VotingEvent", required: true, index: true },
    roundNumber: { type: Number, required: true, min: 1, default: 1 },
    name: { type: String, required: true, trim: true, maxlength: 255 },
    electionMode: { type: String, enum: ["BY_MAJOR", "WHOLE"], required: true, index: true },
    status: {
      type: String,
      enum: ["DRAFT", "READY", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"],
      default: "DRAFT",
      index: true,
    },
    durationSeconds: { type: Number, required: true, min: 60, max: 43_200 },
    startedAt: { type: Date, default: null },
    pausedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    deadlineAt: { type: Date, default: null },
    remainingMs: { type: Number, default: null },
    archivedFromSessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", default: null },
    candidateSnapshots: { type: [candidateSnapshotSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);
votingSessionSchema.index({ status: 1, deadlineAt: 1 });
votingSessionSchema.index({ eventId: 1, createdAt: -1 });

export const VotingEventModel: Model<IVotingEvent> = getOrCreateModel<IVotingEvent>(
  "VotingEvent",
  votingEventSchema,
);
export const VotingSessionModel: Model<IVotingSession> = getOrCreateModel<IVotingSession>(
  "VotingSession",
  votingSessionSchema,
);
