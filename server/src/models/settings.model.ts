import { Schema, Types, type Model } from "mongoose";
import type { ElectionMode } from "./election.model.js";
import { getOrCreateModel } from "./model-helper.js";

export interface ISystemSettings {
  _id: string;
  enforceOneVotePerEmail: boolean;
  privacyBlurDefault: boolean;
  hideLiveVoteCounts: boolean;
  votingSystemLocked: boolean;
  redAlertSoundEnabled: boolean;
  redAlertVolume: number;
  redAlertFinalTenOnly: boolean;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const systemSettingsSchema = new Schema<ISystemSettings>(
  {
    _id: { type: String, default: "singleton" },
    enforceOneVotePerEmail: { type: Boolean, default: true },
    privacyBlurDefault: { type: Boolean, default: false },
    hideLiveVoteCounts: { type: Boolean, default: false },
    votingSystemLocked: { type: Boolean, default: false },
    redAlertSoundEnabled: { type: Boolean, default: true },
    redAlertVolume: { type: Number, default: 70, min: 0, max: 100 },
    redAlertFinalTenOnly: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, versionKey: false },
);

export interface IElectionControl {
  _id: string;
  activeMode: ElectionMode | null;
  activeEventId: Types.ObjectId | null;
  activeSessionId: Types.ObjectId | null;
  lockedAt: Date | null;
  updatedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const electionControlSchema = new Schema<IElectionControl>(
  {
    _id: { type: String, default: "singleton" },
    activeMode: { type: String, enum: ["BY_MAJOR", "WHOLE", null], default: null },
    activeEventId: { type: Schema.Types.ObjectId, ref: "VotingEvent", default: null },
    activeSessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", default: null },
    lockedAt: { type: Date, default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, versionKey: false },
);

export const SystemSettingsModel: Model<ISystemSettings> = getOrCreateModel<ISystemSettings>(
  "SystemSettings",
  systemSettingsSchema,
);
export const ElectionControlModel: Model<IElectionControl> = getOrCreateModel<IElectionControl>(
  "ElectionControl",
  electionControlSchema,
);
