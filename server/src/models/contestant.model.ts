import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export type ContestantCategory = "KING" | "QUEEN";

export interface IContestant {
  _id: Types.ObjectId;
  bibNumber: string;
  name: string;
  majorId: Types.ObjectId;
  category: ContestantCategory;
  createdAt: Date;
  updatedAt: Date;
}

const contestantSchema = new Schema<IContestant>(
  {
    bibNumber: { type: String, required: true, trim: true, maxlength: 50 },
    name: { type: String, required: true, trim: true, maxlength: 255 },
    majorId: { type: Schema.Types.ObjectId, ref: "Major", required: true, index: true },
    category: { type: String, enum: ["KING", "QUEEN"], required: true, index: true },
  },
  { timestamps: true, versionKey: false },
);
contestantSchema.index({ majorId: 1, category: 1, bibNumber: 1 }, { unique: true });

export const ContestantModel: Model<IContestant> = getOrCreateModel<IContestant>(
  "Contestant",
  contestantSchema,
);
