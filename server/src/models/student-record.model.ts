import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export type StudentRecordStatus = "ACTIVE" | "DISABLED";

export interface IStudentRecord {
  _id: Types.ObjectId;
  rollNumber: string;
  name: string;
  normalizedName: string;
  email: string | null;
  majorId: Types.ObjectId;
  majorCode: string;
  majorName: string;
  yearLabel: string | null;
  status: StudentRecordStatus;
  sourceFilename: string | null;
  importedBy: Types.ObjectId | null;
  registeredUserId: Types.ObjectId | null;
  registeredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const studentRecordSchema = new Schema<IStudentRecord>(
  {
    rollNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 100,
    },
    name: { type: String, required: true, trim: true, maxlength: 255 },
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 255,
      index: true,
    },
    email: {
      type: String,
      default: null,
      trim: true,
      lowercase: true,
      maxlength: 255,
    },
    majorId: {
      type: Schema.Types.ObjectId,
      ref: "Major",
      required: true,
      index: true,
    },
    majorCode: { type: String, required: true, trim: true, uppercase: true, maxlength: 50 },
    majorName: { type: String, required: true, trim: true, maxlength: 255 },
    yearLabel: { type: String, default: null, trim: true, maxlength: 50 },
    status: {
      type: String,
      enum: ["ACTIVE", "DISABLED"],
      default: "ACTIVE",
      index: true,
    },
    sourceFilename: { type: String, default: null, maxlength: 255 },
    importedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    registeredUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    registeredAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

studentRecordSchema.index({ rollNumber: 1 }, { unique: true });

studentRecordSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: "string" } },
  },
);

studentRecordSchema.index(
  { registeredUserId: 1 },
  {
    unique: true,
    partialFilterExpression: { registeredUserId: { $type: "objectId" } },
  },
);

export const StudentRecordModel: Model<IStudentRecord> = getOrCreateModel<IStudentRecord>(
  "StudentRecord",
  studentRecordSchema,
);
