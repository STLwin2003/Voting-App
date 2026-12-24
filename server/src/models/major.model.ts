import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export type BadgeStyle = "gold" | "navy" | "emerald";

export interface IMajor {
  _id: Types.ObjectId;
  name: string;
  code: string;
  badgeStyle: BadgeStyle;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const majorSchema = new Schema<IMajor>(
  {
    name: { type: String, required: true, trim: true, maxlength: 255 },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true, maxlength: 50 },
    badgeStyle: { type: String, enum: ["gold", "navy", "emerald"], default: "gold" },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

export const MajorModel: Model<IMajor> = getOrCreateModel<IMajor>("Major", majorSchema);
