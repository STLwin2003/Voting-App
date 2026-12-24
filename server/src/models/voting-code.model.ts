import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export type VotingCodeStatus = "ACTIVE" | "REVOKED";
export type VotingCodeEmailStatus = "PENDING" | "SENT" | "FAILED";

export interface IVotingCode {
  _id: Types.ObjectId;
  eventId: Types.ObjectId;
  userId: Types.ObjectId;
  codeHash: string;
  codeHint: string;
  generationVersion: number;
  status: VotingCodeStatus;
  emailStatus?: VotingCodeEmailStatus;
  emailLastError?: string | null;
  emailSentAt?: Date | null;
  emailAttemptedAt?: Date | null;
  expiresAt?: Date | null;
  generatedBy: Types.ObjectId;
  generatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const votingCodeSchema = new Schema<IVotingCode>(
  {
    eventId: { type: Schema.Types.ObjectId, ref: "VotingEvent", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    codeHash: { type: String, required: true, maxlength: 128 },
    codeHint: { type: String, required: true, maxlength: 32 },
    generationVersion: { type: Number, required: true, default: 1, min: 1 },
    status: {
      type: String,
      enum: ["ACTIVE", "REVOKED"],
      required: true,
      default: "ACTIVE",
      index: true,
    },
    emailStatus: {
      type: String,
      enum: ["PENDING", "SENT", "FAILED"],
      default: "PENDING",
      index: true,
    },
    emailLastError: { type: String, default: null, maxlength: 255 },
    emailSentAt: { type: Date, default: null },
    emailAttemptedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    generatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    generatedAt: { type: Date, required: true, default: () => new Date() },
  },
  { timestamps: true, versionKey: false },
);

// Each registered student account has at most one voting code record per voting event.
votingCodeSchema.index({ eventId: 1, userId: 1 }, { unique: true });
// Every generated code hash must be globally unique.
votingCodeSchema.index({ codeHash: 1 }, { unique: true });
// Fast expiration lookup and MongoDB TTL safety net (primary cleanup runs via backend scheduler).
votingCodeSchema.index({ eventId: 1, expiresAt: 1 });
votingCodeSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: "date" } } },
);

export interface IVotingCodeUsage {
  _id: Types.ObjectId;
  votingCodeId: Types.ObjectId;
  userId: Types.ObjectId;
  eventId: Types.ObjectId;
  roundNumber: number;
  sessionId: Types.ObjectId;
  usedAt: Date;
}

/**
 * Tracks voting code consumption per voting event round (never linked to BallotModel).
 * Separate events have independent eventId values so the same assigned student code
 * can be used once per eligible voting event.
 */
const votingCodeUsageSchema = new Schema<IVotingCodeUsage>(
  {
    votingCodeId: { type: Schema.Types.ObjectId, ref: "VotingCode", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "VotingEvent", required: true, index: true },
    roundNumber: { type: Number, required: true, default: 1, min: 1 },
    sessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", required: true, index: true },
    usedAt: { type: Date, required: true, default: () => new Date() },
  },
  { timestamps: false, versionKey: false },
);

votingCodeUsageSchema.index(
  { votingCodeId: 1, eventId: 1, roundNumber: 1 },
  { unique: true },
);
votingCodeUsageSchema.index(
  { userId: 1, eventId: 1, roundNumber: 1 },
  { unique: true },
);
votingCodeUsageSchema.index(
  { sessionId: 1, userId: 1 },
  { unique: true },
);

export const VotingCodeModel: Model<IVotingCode> = getOrCreateModel<IVotingCode>(
  "VotingCode",
  votingCodeSchema,
);
export const VotingCodeUsageModel: Model<IVotingCodeUsage> = getOrCreateModel<IVotingCodeUsage>(
  "VotingCodeUsage",
  votingCodeUsageSchema,
);
