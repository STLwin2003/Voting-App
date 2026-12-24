import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export interface IActivityLog {
  _id: Types.ObjectId;
  kind: string;
  title: string;
  subtitle: string;
  sessionId: Types.ObjectId | null;
  at: Date;
}

const activityLogSchema = new Schema<IActivityLog>(
  {
    kind: { type: String, required: true },
    title: { type: String, required: true },
    subtitle: { type: String, required: true },
    sessionId: { type: Schema.Types.ObjectId, ref: "VotingSession", default: null },
    at: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: false, versionKey: false },
);

export const ActivityLogModel: Model<IActivityLog> = getOrCreateModel<IActivityLog>(
  "ActivityLog",
  activityLogSchema,
);
