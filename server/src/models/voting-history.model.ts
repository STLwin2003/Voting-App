import { Schema, Types, type Model } from "mongoose";
import type { ElectionMode } from "./election.model.js";
import { getOrCreateModel } from "./model-helper.js";

export interface IVotingHistory {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  eventId: Types.ObjectId;
  roundNumber: number;
  electionMode: ElectionMode;
  voterId: Types.ObjectId;
  voterRole: "STUDENT" | "STAFF";
  studentName: string;
  rollNumber: string | null;
  majorId: Types.ObjectId | null;
  majorCode: string | null;
  majorName: string | null;
  kingContestantId: Types.ObjectId | null;
  kingCandidateName: string | null;
  kingBibNumber: string | null;
  queenContestantId: Types.ObjectId | null;
  queenCandidateName: string | null;
  queenBibNumber: string | null;
  votedAt: Date;
}

const votingHistorySchema = new Schema<IVotingHistory>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", required: true, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "VotingEvent", required: true, index: true },
    roundNumber: { type: Number, required: true, default: 1, min: 1 },
    electionMode: { type: String, enum: ["BY_MAJOR", "WHOLE"], required: true },
    voterId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    voterRole: { type: String, enum: ["STUDENT", "STAFF"], required: true },
    studentName: { type: String, required: true, trim: true, maxlength: 255, index: true },
    rollNumber: { type: String, default: null, trim: true, maxlength: 100 },
    majorId: { type: Schema.Types.ObjectId, ref: "Major", default: null },
    majorCode: { type: String, default: null, trim: true, maxlength: 50 },
    majorName: { type: String, default: null, trim: true, maxlength: 255 },
    kingContestantId: { type: Schema.Types.ObjectId, default: null },
    kingCandidateName: { type: String, default: null, trim: true, maxlength: 255 },
    kingBibNumber: { type: String, default: null, trim: true, maxlength: 50 },
    queenContestantId: { type: Schema.Types.ObjectId, default: null },
    queenCandidateName: { type: String, default: null, trim: true, maxlength: 255 },
    queenBibNumber: { type: String, default: null, trim: true, maxlength: 50 },
    votedAt: { type: Date, required: true, default: () => new Date(), index: true },
  },
  { timestamps: false, versionKey: false },
);

// Prevent duplicate voting history entries per voter in a session or event round.
votingHistorySchema.index({ sessionId: 1, voterId: 1 }, { unique: true });
votingHistorySchema.index({ eventId: 1, roundNumber: 1, voterId: 1 }, { unique: true });
votingHistorySchema.index({ votedAt: -1, _id: -1 });

export const VotingHistoryModel: Model<IVotingHistory> = getOrCreateModel<IVotingHistory>(
  "VotingHistory",
  votingHistorySchema,
);
