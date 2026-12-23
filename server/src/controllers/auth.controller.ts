import { randomBytes, randomUUID } from "node:crypto";
import type { RequestHandler, Response } from "express";
import { SignJWT } from "jose";
import mongoose from "mongoose";
import { z } from "zod";
import { parseAuthEnvironment, type AuthEnvironment } from "../config/env.js";
import { toMongoSafeUser } from "../middleware/auth.middleware.js";
import { AuthSessionModel, MajorModel, OtpTokenModel, UserModel, type IUser } from "../models/index.js";
import {
  generateOtpCode,
  isMongoDuplicateError,
  normalizeAdminName,
  normalizeEmail,
  normalizeRollNumber,
  sha256Hex,
} from "../services/election-rules.service.js";
import { createSmtpMailer, type OtpMailer } from "../services/mailer.service.js";
import { HttpError } from "../utils/http-error.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { ttlToMilliseconds } from "../utils/token-ttl.js";

const registerSchema = z
  .object({
    email: z.string().trim().email("Enter a valid email address").max(255),
    name: z.string().trim().min(1, "Full name is required").max(255),
    roll_number: z.string().trim().min(1, "Roll number is required").max(100),
    major_id: z.string().trim().min(1, "Select an active major"),
    password: z.string().min(6, "Password must be at least 6 characters").max(128),
  })
  .strict();

const loginSchema = z
  .object({
    email: z.string().trim().email("Enter a valid email address").max(255),
    password: z.string().min(1, "Password is required").max(128),
  })
  .strict();

export const adminLoginSchema = z
  .object({
    name: z.string().trim().min(1, "Admin name is required").max(255),
    password: z.string().min(1, "Password is required").max(128),
    rememberMe: z.boolean().optional().default(false),
  })
  .strict();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sessionDurationMs(cfg: AuthEnvironment, rememberMe: boolean): number {
  const full = ttlToMilliseconds(cfg.refreshTokenTtl);
  return rememberMe ? full : Math.min(full, 24 * 60 * 60 * 1_000);
}

const forgotSchema = z.object({ email: z.string().trim().email().max(255) }).strict();
const verifyOtpSchema = z
  .object({
    email: z.string().trim().email().max(255),
    code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"),
    purpose: z.enum(["EMAIL_VERIFY", "PASSWORD_RESET"]).default("PASSWORD_RESET"),
  })
  .strict();
const resetPasswordSchema = z
  .object({
    resetToken: z.string().trim().min(16),
    newPassword: z.string().min(6, "Password must be at least 6 characters").max(128),
  })
  .strict();

function setRefreshCookie(res: Response, token: string, cfg: AuthEnvironment, rememberMe = true) {
  res.cookie(cfg.cookieName, token, {
    httpOnly: true,
    sameSite: cfg.cookieSameSite,
    secure: cfg.cookieSecure,
    ...(rememberMe ? { maxAge: ttlToMilliseconds(cfg.refreshTokenTtl) } : {}),
    path: "/api/v1/auth",
    ...(cfg.cookieDomain ? { domain: cfg.cookieDomain } : {}),
  });
}

async function signAccessToken(userId: string, cfg: AuthEnvironment): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(userId)
    .setIssuer(cfg.jwtIssuer)
    .setAudience(cfg.jwtAudience)
    .setIssuedAt()
    .setExpirationTime(cfg.accessTokenTtl)
    .sign(new TextEncoder().encode(cfg.jwtAccessSecret));
}

export interface AuthControllerOptions {
  mailer?: OtpMailer;
  getConfig?: () => AuthEnvironment;
}

export function createAuthController(options: AuthControllerOptions = {}) {
  const mailer = options.mailer ?? createSmtpMailer();
  const getConfig = options.getConfig ?? parseAuthEnvironment;

  const register: RequestHandler = async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid registration details");
    }
    if (!mongoose.isValidObjectId(parsed.data.major_id)) {
      throw new HttpError(400, "Select a valid active major");
    }
    const major = await MajorModel.findOne({ _id: parsed.data.major_id, isActive: true }).lean();
    if (!major) throw new HttpError(400, "Select an active major");

    const email = normalizeEmail(parsed.data.email);
    const rollNumber = normalizeRollNumber(parsed.data.roll_number);
    const passwordHash = await hashPassword(parsed.data.password);

    let created: IUser;
    try {
      const doc = await UserModel.create({
        name: parsed.data.name,
        email,
        emailVerified: false,
        emailVerifiedAt: null,
        rollNumber,
        majorId: major._id,
        departmentName: null,
        position: null,
        passwordHash,
        role: "STUDENT",
        adminPermission: null,
        status: "ACTIVE",
      });
      created = doc.toObject() as IUser;
    } catch (error) {
      if (isMongoDuplicateError(error)) {
        throw new HttpError(409, "An account with this email or roll number already exists");
      }
      throw error;
    }

    let verificationEmailSent = false;
    if (mailer.isConfigured()) {
      const code = generateOtpCode();
      await OtpTokenModel.create({
        userId: created._id,
        email,
        purpose: "EMAIL_VERIFY",
        codeHash: sha256Hex(code),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
      await mailer.sendOtp({ to: email, code, purpose: "EMAIL_VERIFY" });
      verificationEmailSent = true;
    }

    res.status(201).json({
      success: true,
      user: toMongoSafeUser(created),
      verificationEmailSent,
    });
  };

  const login: RequestHandler = async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Enter email and password");
    }
    const email = normalizeEmail(parsed.data.email);
    const user = await UserModel.findOne({ email }).lean<IUser | null>();
    if (!user || !user.passwordHash) {
      await hashPassword(parsed.data.password);
      throw new HttpError(401, "Invalid email or password");
    }
    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid || user.status !== "ACTIVE") {
      throw new HttpError(401, "Invalid email or password");
    }

    const cfg = getConfig();
    const refreshToken = randomBytes(32).toString("base64url");
    await AuthSessionModel.create({
      userId: user._id,
      familyId: randomUUID(),
      refreshTokenHash: sha256Hex(refreshToken),
      rememberMe: true,
      expiresAt: new Date(Date.now() + sessionDurationMs(cfg, true)),
      revokedAt: null,
    });

    setRefreshCookie(res, refreshToken, cfg, true);
    res.json({
      success: true,
      accessToken: await signAccessToken(user._id.toString(), cfg),
      user: toMongoSafeUser(user),
    });
  };

  const adminLogin: RequestHandler = async (req, res) => {
    const parsed = adminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Enter admin name and password");
    }
    const normalized = normalizeAdminName(parsed.data.name);
    const trimmed = parsed.data.name.trim().replace(/\s+/g, " ");
    const exactRegex = new RegExp(`^${escapeRegex(trimmed)}$`, "i");

    const user = await UserModel.findOne({
      role: { $in: ["ADMIN", "SUPER_ADMIN"] },
      $or: [{ normalizedAdminName: normalized }, { name: exactRegex }],
    }).lean<IUser | null>();

    if (!user || !user.passwordHash) {
      await hashPassword(parsed.data.password);
      throw new HttpError(401, "Invalid admin name or password");
    }
    const valid = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!valid || user.status !== "ACTIVE") {
      throw new HttpError(401, "Invalid admin name or password");
    }

    if (!user.normalizedAdminName) {
      void UserModel.updateOne(
        { _id: user._id, normalizedAdminName: null },
        { $set: { normalizedAdminName: normalized } },
      ).catch(() => {});
    }

    const rememberMe = parsed.data.rememberMe ?? false;
    const cfg = getConfig();
    const refreshToken = randomBytes(32).toString("base64url");
    await AuthSessionModel.create({
      userId: user._id,
      familyId: randomUUID(),
      refreshTokenHash: sha256Hex(refreshToken),
      rememberMe,
      expiresAt: new Date(Date.now() + sessionDurationMs(cfg, rememberMe)),
      revokedAt: null,
    });

    setRefreshCookie(res, refreshToken, cfg, rememberMe);
    res.json({
      success: true,
      accessToken: await signAccessToken(user._id.toString(), cfg),
      user: toMongoSafeUser(user),
    });
  };

  const refresh: RequestHandler = async (req, res) => {
    const cfg = getConfig();
    const cookieToken = req.cookies?.[cfg.cookieName] as string | undefined;
    if (!cookieToken) throw new HttpError(401, "Refresh session missing");

    const now = new Date();
    const hash = sha256Hex(cookieToken);
    const existing = await AuthSessionModel.findOne({
      refreshTokenHash: hash,
      revokedAt: null,
      expiresAt: { $gt: now },
    });
    if (!existing) throw new HttpError(401, "Invalid or expired refresh session");

    const user = await UserModel.findById(existing.userId).lean<IUser | null>();
    if (!user || user.status !== "ACTIVE") throw new HttpError(401, "Account inactive");

    const rememberMe = existing.rememberMe ?? true;
    existing.revokedAt = now;
    await existing.save();

    const newRefresh = randomBytes(32).toString("base64url");
    await AuthSessionModel.create({
      userId: user._id,
      familyId: existing.familyId,
      refreshTokenHash: sha256Hex(newRefresh),
      rememberMe,
      expiresAt: new Date(now.getTime() + sessionDurationMs(cfg, rememberMe)),
      revokedAt: null,
    });

    setRefreshCookie(res, newRefresh, cfg, rememberMe);
    res.json({
      success: true,
      accessToken: await signAccessToken(user._id.toString(), cfg),
      user: toMongoSafeUser(user),
    });
  };

  const logout: RequestHandler = async (req, res) => {
    const cfg = getConfig();
    const cookieToken = req.cookies?.[cfg.cookieName] as string | undefined;
    if (cookieToken) {
      await AuthSessionModel.updateOne(
        { refreshTokenHash: sha256Hex(cookieToken), revokedAt: null },
        { $set: { revokedAt: new Date() } },
      );
    }
    res.clearCookie(cfg.cookieName, {
      httpOnly: true,
      sameSite: cfg.cookieSameSite,
      secure: cfg.cookieSecure,
      path: "/api/v1/auth",
      ...(cfg.cookieDomain ? { domain: cfg.cookieDomain } : {}),
    });
    res.json({ success: true });
  };

  const me: RequestHandler = (req, res) => {
    res.json({ success: true, user: req.mongoUser });
  };

  const sendVerificationOtp: RequestHandler = async (req, res) => {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, "Enter a valid email address");
    if (!mailer.isConfigured()) {
      throw new HttpError(
        503,
        "SMTP email delivery is not configured in server/.env. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM.",
      );
    }
    const email = normalizeEmail(parsed.data.email);
    const user = await UserModel.findOne({ email, status: "ACTIVE" }).lean<IUser | null>();
    if (user && !user.emailVerified) {
      const code = generateOtpCode();
      await OtpTokenModel.deleteMany({ userId: user._id, purpose: "EMAIL_VERIFY", usedAt: null });
      await OtpTokenModel.create({
        userId: user._id,
        email,
        purpose: "EMAIL_VERIFY",
        codeHash: sha256Hex(code),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
      await mailer.sendOtp({ to: email, code, purpose: "EMAIL_VERIFY" });
    }
    res.json({
      success: true,
      message: "If the account exists and needs verification, a 6-digit code has been sent.",
    });
  };

  const forgotPassword: RequestHandler = async (req, res) => {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, "Enter a valid email address");
    if (!mailer.isConfigured()) {
      throw new HttpError(
        503,
        "SMTP email delivery is not configured in server/.env. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM.",
      );
    }
    const email = normalizeEmail(parsed.data.email);
    const user = await UserModel.findOne({ email, status: "ACTIVE" }).lean<IUser | null>();
    if (user) {
      const code = generateOtpCode();
      await OtpTokenModel.deleteMany({ userId: user._id, purpose: "PASSWORD_RESET", usedAt: null });
      await OtpTokenModel.create({
        userId: user._id,
        email,
        purpose: "PASSWORD_RESET",
        codeHash: sha256Hex(code),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      });
      await mailer.sendOtp({ to: email, code, purpose: "PASSWORD_RESET" });
    }
    res.json({
      success: true,
      message: "If an account exists for that email, a 6-digit verification code has been sent.",
    });
  };

  const verifyOtp: RequestHandler = async (req, res) => {
    const parsed = verifyOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid verification code");
    }
    const email = normalizeEmail(parsed.data.email);
    const now = new Date();
    const record = await OtpTokenModel.findOne({
      email,
      purpose: parsed.data.purpose,
      usedAt: null,
      expiresAt: { $gt: now },
    }).sort({ createdAt: -1 });

    if (!record) throw new HttpError(400, "Verification code is invalid or expired");
    if (record.attempts >= record.maxAttempts) {
      throw new HttpError(429, "Too many failed attempts. Request a new verification code.");
    }

    if (record.codeHash !== sha256Hex(parsed.data.code)) {
      record.attempts += 1;
      await record.save();
      throw new HttpError(400, "Incorrect verification code");
    }

    if (parsed.data.purpose === "EMAIL_VERIFY") {
      record.usedAt = now;
      await record.save();
      await UserModel.updateOne(
        { _id: record.userId },
        { $set: { emailVerified: true, emailVerifiedAt: now } },
      );
      res.json({ success: true, verified: true });
      return;
    }

    const resetToken = randomBytes(32).toString("base64url");
    record.resetTokenHash = sha256Hex(resetToken);
    record.resetTokenExpiresAt = new Date(now.getTime() + 15 * 60_000);
    await record.save();
    res.json({ success: true, resetToken });
  };

  const resetPassword: RequestHandler = async (req, res) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid reset request");
    }
    const now = new Date();
    const record = await OtpTokenModel.findOne({
      resetTokenHash: sha256Hex(parsed.data.resetToken),
      purpose: "PASSWORD_RESET",
      usedAt: null,
      resetTokenExpiresAt: { $gt: now },
    });
    if (!record) throw new HttpError(400, "Reset session is invalid or expired");

    const passwordHash = await hashPassword(parsed.data.newPassword);
    await UserModel.updateOne({ _id: record.userId }, { $set: { passwordHash } });
    record.usedAt = now;
    await record.save();
    await AuthSessionModel.updateMany(
      { userId: record.userId, revokedAt: null },
      { $set: { revokedAt: now } },
    );

    res.json({ success: true, message: "Password updated. Sign in with your new password." });
  };

  return {
    register,
    login,
    adminLogin,
    refresh,
    logout,
    me,
    sendVerificationOtp,
    forgotPassword,
    verifyOtp,
    resetPassword,
    getConfig,
  };
}
