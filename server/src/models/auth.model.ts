import { Schema, Types, type Model } from "mongoose";
import { getOrCreateModel } from "./model-helper.js";

export interface IAuthSession {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  familyId: string;
  refreshTokenHash: string;
  rememberMe: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const authSessionSchema = new Schema<IAuthSession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    familyId: { type: String, required: true, index: true },
    refreshTokenHash: { type: String, required: true, unique: true },
    rememberMe: { type: Boolean, default: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);
authSessionSchema.index({ userId: 1, revokedAt: 1 });

export interface IOtpToken {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  email: string;
  purpose: "EMAIL_VERIFY" | "PASSWORD_RESET";
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  resetTokenHash: string | null;
  resetTokenExpiresAt: Date | null;
  usedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const otpTokenSchema = new Schema<IOtpToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true, index: true },
    purpose: { type: String, enum: ["EMAIL_VERIFY", "PASSWORD_RESET"], required: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    resetTokenHash: { type: String, default: null, sparse: true, unique: true },
    resetTokenExpiresAt: { type: Date, default: null },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 600 } },
  },
  { timestamps: true, versionKey: false },
);

export const AuthSessionModel: Model<IAuthSession> = getOrCreateModel<IAuthSession>(
  "AuthSession",
  authSessionSchema,
);
export const OtpTokenModel: Model<IOtpToken> = getOrCreateModel<IOtpToken>(
  "OtpToken",
  otpTokenSchema,
);
