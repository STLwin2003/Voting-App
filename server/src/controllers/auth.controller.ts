import { randomBytes, randomUUID } from "node:crypto";
import type { RequestHandler, Response } from "express";
import { SignJWT } from "jose";
import mongoose from "mongoose";
import { z } from "zod";
import { env, parseAuthEnvironment, type AuthEnvironment } from "../config/env.js";
import { toMongoSafeUser } from "../middleware/auth.middleware.js";
import {
  AuthSessionModel,
  MajorModel,
  OtpTokenModel,
  StudentRecordModel,
  UserModel,
  type IStudentRecord,
  type IUser,
} from "../models/index.js";
import {
  generateOtpCode,
  isMongoDuplicateError,
  normalizeAdminName,
  normalizeEmail,
  normalizeRollNumber,
  sha256Hex,
} from "../services/election-rules.service.js";
import { createSmtpMailer, type OtpMailer } from "../services/mailer.service.js";
import {
  extractDuplicateKeyField,
  normalizeStudentNameForMatch,
  runWithOptionalTransaction,
} from "../services/voting-code.service.js";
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

export const teacherLoginSchema = z
  .object({
    department: z.string().trim().min(1, "Select your department").max(255),
    name: z.string().trim().min(1, "Select your name").max(255),
  })
  .strict();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function assertAllowedOrigin(originHeader: string | undefined): void {
  if (!originHeader) return;
  if (!env.corsOrigins.includes(originHeader)) {
    throw new HttpError(403, "Cross-origin request rejected");
  }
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
    purpose: z.literal("PASSWORD_RESET").default("PASSWORD_RESET"),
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

  async function issueAuthSession(
    res: Response,
    user: IUser,
    cfg: AuthEnvironment,
    rememberMe: boolean,
  ): Promise<string> {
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
    return signAccessToken(user._id.toString(), cfg);
  }

  const register: RequestHandler = async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid registration details");
    }
    if (!mongoose.isValidObjectId(parsed.data.major_id)) {
      throw new HttpError(400, "Select a valid active major");
    }
    const cfg = getConfig();
    const major = await MajorModel.findOne({ _id: parsed.data.major_id, isActive: true }).lean();
    if (!major) throw new HttpError(400, "Select an active major");

    const email = normalizeEmail(parsed.data.email);
    const rollNumber = normalizeRollNumber(parsed.data.roll_number.replace(/\s+/g, " "));
    const normalizedName = normalizeStudentNameForMatch(parsed.data.name);

    // Validate student identity against the official admin-imported student roster.
    const studentRecord = await StudentRecordModel.findOne({ rollNumber }).lean<IStudentRecord | null>();
    if (!studentRecord) {
      throw new HttpError(
        403,
        "Student record not found in the official imported roster. Please check your Roll No. or contact the administrator.",
      );
    }
    if (studentRecord.status !== "ACTIVE") {
      throw new HttpError(
        403,
        "Your student record is currently disabled for registration. Please contact the administrator.",
      );
    }
    if (studentRecord.normalizedName !== normalizedName) {
      throw new HttpError(
        403,
        "Full name does not match the official student record.",
      );
    }
    if (studentRecord.majorId.toString() !== major._id.toString()) {
      throw new HttpError(
        403,
        "Selected major does not match the official student record.",
      );
    }
    if (studentRecord.email && studentRecord.email !== email) {
      throw new HttpError(
        403,
        "Email address does not match the official student record.",
      );
    }
    if (studentRecord.registeredUserId !== null) {
      throw new HttpError(
        409,
        "An account has already been registered for this student.",
      );
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const now = new Date();
    const newUserId = new mongoose.Types.ObjectId();

    let created: IUser;
    try {
      created = await runWithOptionalTransaction(async (dbSession) => {
        // Atomically claim the roster record so concurrent registrations cannot create duplicates.
        const claimOpts = dbSession ? { new: true, session: dbSession } : { new: true };
        const claimed = await StudentRecordModel.findOneAndUpdate(
          { _id: studentRecord._id, status: "ACTIVE", registeredUserId: null },
          { $set: { registeredUserId: newUserId, registeredAt: now } },
          claimOpts,
        );
        if (!claimed) {
          throw new HttpError(
            409,
            "An account has already been registered for this student.",
          );
        }

        const userPayload = {
          _id: newUserId,
          name: studentRecord.name,
          email,
          emailVerified: false,
          emailVerifiedAt: null,
          rollNumber,
          studentRecordId: studentRecord._id,
          majorId: major._id,
          departmentName: null,
          position: null,
          passwordHash,
          role: "STUDENT" as const,
          adminPermission: null,
          status: "ACTIVE" as const,
        };

        try {
          const [doc] = dbSession
            ? await UserModel.create([userPayload], { session: dbSession })
            : [await UserModel.create(userPayload)];
          if (!doc) {
            throw new HttpError(500, "Could not create student account");
          }
          return doc.toObject() as IUser;
        } catch (userCreateError) {
          if (!dbSession) {
            await StudentRecordModel.updateOne(
              { _id: studentRecord._id, registeredUserId: newUserId },
              { $set: { registeredUserId: null, registeredAt: null } },
            ).catch(() => undefined);
          }
          throw userCreateError;
        }
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (isMongoDuplicateError(error)) {
        const dupField = extractDuplicateKeyField(error);
        if (dupField?.includes("studentRecordId") || dupField?.includes("registeredUserId")) {
          throw new HttpError(409, "An account has already been registered for this student.");
        }
        throw new HttpError(409, "An account with this email or roll number already exists");
      }
      throw error;
    }

    const accessToken = await issueAuthSession(res, created, cfg, true);
    res.status(201).json({
      success: true,
      accessToken,
      user: toMongoSafeUser(created),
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
    const accessToken = await issueAuthSession(res, user, cfg, true);
    res.json({
      success: true,
      accessToken,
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

  const listLoginTeachers: RequestHandler = async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const docs = await UserModel.find(
      {
        role: "STAFF",
        status: "ACTIVE",
        departmentName: { $type: "string", $ne: "" },
      },
      { name: 1, departmentName: 1 },
    )
      .sort({ departmentName: 1, name: 1 })
      .lean<Array<{ _id: mongoose.Types.ObjectId; name: string; departmentName: string | null }>>();
    res.json({
      success: true,
      teachers: docs
        .filter((d) => typeof d.departmentName === "string" && d.departmentName.trim().length > 0)
        .map((d) => ({
          id: d._id.toString(),
          name: d.name.trim(),
          departmentName: d.departmentName!.trim(),
        })),
    });
  };

  const teacherLogin: RequestHandler = async (req, res) => {
    const parsed = teacherLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Select department and name");
    }
    const department = parsed.data.department.trim().replace(/\s+/g, " ");
    const name = parsed.data.name.trim().replace(/\s+/g, " ");
    const user = await UserModel.findOne({
      role: "STAFF",
      status: "ACTIVE",
      departmentName: new RegExp(`^${escapeRegex(department)}$`, "i"),
      name: new RegExp(`^${escapeRegex(name)}$`, "i"),
    }).lean<IUser | null>();
    if (!user) {
      throw new HttpError(401, "Selected teacher account was not found or is inactive");
    }

    const cfg = getConfig();
    const accessToken = await issueAuthSession(res, user, cfg, true);
    res.json({
      success: true,
      accessToken,
      user: toMongoSafeUser(user),
    });
  };

  const refresh: RequestHandler = async (req, res) => {
    assertAllowedOrigin(req.headers.origin);
    const cfg = getConfig();
    const cookieToken = req.cookies?.[cfg.cookieName] as string | undefined;
    if (!cookieToken) throw new HttpError(401, "Refresh session missing");

    const now = new Date();
    const hash = sha256Hex(cookieToken);
    // Atomically rotate the refresh session so concurrent requests cannot mint duplicate tokens.
    const existing = await AuthSessionModel.findOneAndUpdate(
      { refreshTokenHash: hash, revokedAt: null, expiresAt: { $gt: now } },
      { $set: { revokedAt: now } },
      { new: true },
    );
    if (!existing) {
      // Reuse detection: if a revoked token is presented again, revoke its entire session family.
      const reused = await AuthSessionModel.findOne({ refreshTokenHash: hash }).lean();
      if (reused && reused.revokedAt !== null) {
        await AuthSessionModel.updateMany(
          { familyId: reused.familyId, revokedAt: null },
          { $set: { revokedAt: now } },
        );
      }
      throw new HttpError(401, "Invalid or expired refresh session");
    }

    const user = await UserModel.findById(existing.userId).lean<IUser | null>();
    if (!user || user.status !== "ACTIVE") {
      await AuthSessionModel.updateMany(
        { familyId: existing.familyId, revokedAt: null },
        { $set: { revokedAt: now } },
      );
      throw new HttpError(401, "Account inactive");
    }

    const rememberMe = existing.rememberMe ?? true;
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
    assertAllowedOrigin(req.headers.origin);
    const cfg = getConfig();
    const cookieToken = req.cookies?.[cfg.cookieName] as string | undefined;
    if (cookieToken) {
      const hash = sha256Hex(cookieToken);
      const session = await AuthSessionModel.findOne({ refreshTokenHash: hash }).lean();
      if (session) {
        await AuthSessionModel.updateMany(
          { familyId: session.familyId, revokedAt: null },
          { $set: { revokedAt: new Date() } },
        );
      }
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
    listLoginTeachers,
    teacherLogin,
    refresh,
    logout,
    me,
    forgotPassword,
    verifyOtp,
    resetPassword,
    getConfig,
  };
}
