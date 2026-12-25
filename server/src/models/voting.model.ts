import { Schema, Types, type Model } from "mongoose";
import type { ContestantCategory } from "./contestant.model.js";
import type { ElectionMode } from "./election.model.js";
import { getOrCreateModel } from "./model-helper.js";

export type ResultStatus = "PENDING" | "READY" | "TIED" | "NO_VOTES" | "CONFIRMED";
export type ResolutionMethod = "DIRECT" | "ADMIN_TIE_OVERRIDE";

export interface IParticipation {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  eventId?: Types.ObjectId | null;
  roundNumber?: number | null;
  voterId: Types.ObjectId;
  voterEmailNormalized: string;
  voterMajorId: Types.ObjectId | null;
  electionMode: ElectionMode;
  acceptedAt: Date;
}

const participationSchema = new Schema<IParticipation>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", required: true, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "VotingEvent", default: null, index: true },
    roundNumber: { type: Number, default: 1, min: 1 },
    voterId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    voterEmailNormalized: { type: String, required: true, lowercase: true, trim: true },
    voterMajorId: { type: Schema.Types.ObjectId, ref: "Major", default: null },
    electionMode: { type: String, enum: ["BY_MAJOR", "WHOLE"], required: true },
    acceptedAt: { type: Date, required: true, default: () => new Date() },
  },
  { timestamps: false, versionKey: false },
);
participationSchema.index({ sessionId: 1, voterId: 1 }, { unique: true });
participationSchema.index({ sessionId: 1, voterEmailNormalized: 1 }, { unique: true });
participationSchema.index(
  { eventId: 1, roundNumber: 1, voterId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      eventId: { $type: "objectId" },
      roundNumber: { $type: "number" },
    },
  },
);
participationSchema.index(
  { eventId: 1, roundNumber: 1, voterEmailNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: {
      eventId: { $type: "objectId" },
      roundNumber: { $type: "number" },
    },
  },
);

/**
 * Anonymous ballot envelope — intentionally omits voterId, email, and timestamps
 * so individual votes cannot be correlated back to voters.
 */
export interface IBallot {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  electionMode: ElectionMode;
  scopeMajorId: Types.ObjectId | null;
  kingContestantId: Types.ObjectId | null;
  queenContestantId: Types.ObjectId | null;
  kingMajorId: Types.ObjectId | null;
  queenMajorId: Types.ObjectId | null;
}

const ballotSchema = new Schema<IBallot>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", required: true, index: true },
    electionMode: { type: String, enum: ["BY_MAJOR", "WHOLE"], required: true },
    scopeMajorId: { type: Schema.Types.ObjectId, ref: "Major", default: null },
    kingContestantId: { type: Schema.Types.ObjectId, default: null, index: true },
    queenContestantId: { type: Schema.Types.ObjectId, default: null, index: true },
    kingMajorId: { type: Schema.Types.ObjectId, default: null },
    queenMajorId: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: false, versionKey: false },
);
ballotSchema.index({ sessionId: 1, kingContestantId: 1 });
ballotSchema.index({ sessionId: 1, queenContestantId: 1 });
ballotSchema.index({ sessionId: 1, kingMajorId: 1 });
ballotSchema.index({ sessionId: 1, queenMajorId: 1 });

export interface IResultScope {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  majorId: Types.ObjectId | null;
  majorName: string | null;
  category: ContestantCategory;
  status: ResultStatus;
  candidates: Array<{
    contestantId: Types.ObjectId;
    bibNumber: string;
    name: string;
    majorId: Types.ObjectId;
    majorName: string;
    voteCount: number;
    rank: number | null;
    isTopTied: boolean;
  }>;
  winner: {
    contestantId: Types.ObjectId;
    resolutionMethod: ResolutionMethod;
    overrideReason: string | null;
    confirmedBy: Types.ObjectId;
    confirmedAt: Date;
  } | null;
  updatedAt: Date;
}

const winnerSubSchema = new Schema(
  {
    contestantId: { type: Schema.Types.ObjectId, required: true },
    resolutionMethod: { type: String, enum: ["DIRECT", "ADMIN_TIE_OVERRIDE"], required: true },
    overrideReason: { type: String, default: null },
    confirmedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    confirmedAt: { type: Date, required: true },
  },
  { _id: false },
);

const resultScopeSchema = new Schema<IResultScope>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", required: true, index: true },
    majorId: { type: Schema.Types.ObjectId, ref: "Major", default: null },
    majorName: { type: String, default: null },
    category: { type: String, enum: ["KING", "QUEEN"], required: true },
    status: { type: String, enum: ["PENDING", "READY", "TIED", "NO_VOTES", "CONFIRMED"], required: true },
    candidates: [
      {
        _id: false,
        contestantId: { type: Schema.Types.ObjectId, required: true },
        bibNumber: { type: String, required: true },
        name: { type: String, required: true },
        majorId: { type: Schema.Types.ObjectId, required: true },
        majorName: { type: String, required: true },
        voteCount: { type: Number, required: true, min: 0 },
        rank: { type: Number, default: null },
        isTopTied: { type: Boolean, default: false },
      },
    ],
    winner: { type: winnerSubSchema, default: null },
    updatedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: false, versionKey: false },
);
resultScopeSchema.index({ sessionId: 1, majorId: 1, category: 1 }, { unique: true });

export interface ITieOverrideAudit {
  _id: Types.ObjectId;
  scopeId: Types.ObjectId;
  sessionId: Types.ObjectId;
  selectedContestantId: Types.ObjectId;
  reason: string;
  originalVoteCounts: Array<{ contestantId: Types.ObjectId; voteCount: number }>;
  actorId: Types.ObjectId;
  createdAt: Date;
}

const tieOverrideAuditSchema = new Schema<ITieOverrideAudit>(
  {
    scopeId: { type: Schema.Types.ObjectId, ref: "ResultScope", required: true, index: true },
    sessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", required: true, index: true },
    selectedContestantId: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, required: true, minlength: 10 },
    originalVoteCounts: [
      {
        _id: false,
        contestantId: { type: Schema.Types.ObjectId, required: true },
        voteCount: { type: Number, required: true },
      },
    ],
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    createdAt: { type: Date, default: () => new Date() },
  },
  { timestamps: false, versionKey: false },
);

export const ParticipationModel: Model<IParticipation> = getOrCreateModel<IParticipation>(
  "Participation",
  participationSchema,
);
export const BallotModel: Model<IBallot> = getOrCreateModel<IBallot>("Ballot", ballotSchema);
export const ResultScopeModel: Model<IResultScope> = getOrCreateModel<IResultScope>(
  "ResultScope",
  resultScopeSchema,
);
export const TieOverrideAuditModel: Model<ITieOverrideAudit> = getOrCreateModel<ITieOverrideAudit>(
  "TieOverrideAudit",
  tieOverrideAuditSchema,
);
