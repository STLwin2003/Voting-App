import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export type BadgeStyle =
  | "green"
  | "blue"
  | "white"
  | "yellow"
  | "black"
  | "gold"
  | "navy"
  | "emerald";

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
    badgeStyle: {
      type: String,
      enum: ["green", "blue", "white", "yellow", "black", "gold", "navy", "emerald"],
      default: "green",
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false },
);

export const MajorModel: Model<IMajor> = getOrCreateModel<IMajor>("Major", majorSchema);
