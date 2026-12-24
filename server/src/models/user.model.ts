import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export type AppRole = "STUDENT" | "STAFF" | "ADMIN" | "SUPER_ADMIN";
export type AdminPermission = "READ" | "READ_WRITE";
export type AccountStatus = "ACTIVE" | "PENDING" | "SUSPENDED";

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  normalizedAdminName: string | null;
  email: string | null;
  emailVerified: boolean;
  emailVerifiedAt: Date | null;
  rollNumber: string | null;
  studentRecordId: Types.ObjectId | null;
  majorId: Types.ObjectId | null;
  departmentName: string | null;
  position: string | null;
  passwordHash: string | null;
  role: AppRole;
  adminPermission: AdminPermission | null;
  status: AccountStatus;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 255 },
    normalizedAdminName: { type: String, default: null, trim: true, lowercase: true, maxlength: 255 },
    email: { type: String, default: null, trim: true, lowercase: true, maxlength: 255 },
    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date, default: null },
    rollNumber: { type: String, default: null, trim: true, uppercase: true, maxlength: 100 },
    studentRecordId: { type: Schema.Types.ObjectId, ref: "StudentRecord", default: null },
    majorId: { type: Schema.Types.ObjectId, ref: "Major", default: null, index: true },
    departmentName: { type: String, default: null, trim: true, maxlength: 255 },
    position: { type: String, default: null, trim: true, maxlength: 255 },
    passwordHash: { type: String, default: null },
    role: { type: String, enum: ["STUDENT", "STAFF", "ADMIN", "SUPER_ADMIN"], required: true, default: "STUDENT", index: true },
    adminPermission: { type: String, enum: ["READ", "READ_WRITE", null], default: null },
    status: { type: String, enum: ["ACTIVE", "PENDING", "SUSPENDED"], default: "ACTIVE", index: true },
  },
  { timestamps: true, versionKey: false },
);

userSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: { email: { $type: "string" } },
  },
);

userSchema.index(
  { normalizedAdminName: 1 },
  {
    unique: true,
    partialFilterExpression: { normalizedAdminName: { $type: "string" } },
  },
);

userSchema.index(
  { rollNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { rollNumber: { $type: "string" } },
  },
);

userSchema.index(
  { studentRecordId: 1 },
  {
    unique: true,
    partialFilterExpression: { studentRecordId: { $type: "objectId" } },
  },
);

export const UserModel: Model<IUser> = getOrCreateModel<IUser>("User", userSchema);
