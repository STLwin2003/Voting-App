import { extname } from "node:path";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import multer, { MulterError } from "multer";
import { z } from "zod";
import { toMongoSafeUser } from "../middleware/auth.middleware.js";
import {
  ActivityLogModel,
  AuthSessionModel,
  MajorModel,
  ParticipationModel,
  StudentRecordModel,
  UserModel,
  VotingCodeModel,
  VotingCodeUsageModel,
  VotingSessionModel,
  type AdminPermission,
  type AppRole,
  type IMajor,
  type IStudentRecord,
  type IUser,
  type IVotingCode,
} from "../models/index.js";
import {
  assertCanManageUser,
  extractYearFromRollNumber,
  isMongoDuplicateError,
  isVoterRole,
  normalizeAdminName,
  normalizeEmail,
  normalizeOptionalText,
  normalizeRollNumber,
} from "../services/election-rules.service.js";
import { normalizeStudentNameForMatch } from "../services/voting-code.service.js";
import { HttpError } from "../utils/http-error.js";
import { hashPassword } from "../utils/password.js";
import {
  buildTeacherKey,
  parseTeacherCsv,
  TeacherCsvValidationError,
  type TeacherRecordInput,
} from "../utils/teachers.csv.js";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const optionalEmailSchema = z
  .union([z.string().trim().email("Enter a valid email address").max(255), z.literal(""), z.null()])
  .optional()
  .transform((value) => {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

const baseCreateFields = {
  name: z.string().trim().min(1, "Full name is required").max(255),
};

export const createUserSchema = z.discriminatedUnion("role", [
  z
    .object({
      ...baseCreateFields,
      role: z.literal("STUDENT"),
      email: z.string().trim().email("Enter a valid email address").max(255),
      password: z.string().min(6, "Password must be at least 6 characters").max(128),
      rollNumber: z.string().trim().min(1, "Roll number is required").max(100),
      majorId: z.string().trim().nullable().optional(),
    })
    .strict(),
  z
    .object({
      ...baseCreateFields,
      role: z.literal("STAFF"),
      departmentName: z.string().trim().min(1, "Department is required").max(255),
      position: z.string().trim().max(255).nullable().optional(),
      email: optionalEmailSchema,
      password: z
        .string()
        .min(6, "Password must be at least 6 characters")
        .max(128)
        .nullable()
        .optional(),
      status: z.enum(["ACTIVE", "PENDING", "SUSPENDED"]).optional().default("ACTIVE"),
    })
    .strict(),
  z
    .object({
      ...baseCreateFields,
      role: z.literal("ADMIN"),
      email: optionalEmailSchema,
      password: z.string().min(6, "Password must be at least 6 characters").max(128),
      adminPermission: z.enum(["READ", "READ_WRITE"], {
        message: "Admin permission must be explicitly set to READ or READ_WRITE",
      }),
    })
    .strict(),
  z
    .object({
      ...baseCreateFields,
      role: z.literal("SUPER_ADMIN"),
      email: optionalEmailSchema,
      password: z.string().min(6, "Password must be at least 6 characters").max(128),
    })
    .strict(),
]);

export const patchUserSchema = z
  .object({
    name: z.string().trim().min(1, "Full name is required").max(255).optional(),
    email: z
      .union([z.string().trim().email("Enter a valid email address").max(255), z.literal(""), z.null()])
      .optional(),
    rollNumber: z.string().trim().max(100).nullable().optional(),
    departmentName: z.string().trim().max(255).nullable().optional(),
    position: z.string().trim().max(255).nullable().optional(),
    role: z.enum(["STUDENT", "STAFF", "ADMIN", "SUPER_ADMIN"]).optional(),
    adminPermission: z.enum(["READ", "READ_WRITE"]).nullable().optional(),
    majorId: z.string().trim().nullable().optional(),
    status: z.enum(["ACTIVE", "PENDING", "SUSPENDED"]).optional(),
    emailVerified: z.boolean().optional(),
  })
  .strict();

const resetPasswordSchema = z.object({ password: z.string().min(6).max(128) }).strict();

const ROLE_LABELS: Record<AppRole, string> = {
  STUDENT: "Student",
  STAFF: "Staff",
  ADMIN: "Admin",
  SUPER_ADMIN: "Super Admin",
};

const VALID_ROLES = new Set<AppRole>(["STUDENT", "STAFF", "ADMIN", "SUPER_ADMIN"]);
const VALID_ADMIN_PERMISSIONS = new Set<AdminPermission>(["READ", "READ_WRITE"]);

function parseRoleFilter(raw: unknown): Set<AppRole> | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (!upper || upper === "ALL") return null;
  const parsed = new Set<AppRole>();
  for (const token of upper.split(",").map((part) => part.trim()).filter(Boolean)) {
    if (!VALID_ROLES.has(token as AppRole)) {
      throw new HttpError(400, `Invalid role filter: ${token}`);
    }
    parsed.add(token as AppRole);
  }
  return parsed.size > 0 ? parsed : null;
}

function parseAdminPermissionFilter(raw: unknown): AdminPermission | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (!upper || upper === "ALL") return null;
  if (!VALID_ADMIN_PERMISSIONS.has(upper as AdminPermission)) {
    throw new HttpError(400, `Invalid admin permission filter: ${upper}`);
  }
  return upper as AdminPermission;
}

function adminAccountLabel(role: AppRole, adminPermission: AdminPermission | null): string {
  if (role === "SUPER_ADMIN") return "Super Admin";
  return adminPermission === "READ_WRITE" ? "Super Admin" : "Admin";
}

function normalizeStoredAdminName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export const listUsers: RequestHandler = async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const roles = parseRoleFilter(req.query.role);
  const adminPermission = parseAdminPermissionFilter(req.query.adminPermission);
  const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "ALL";
  const voted = typeof req.query.voted === "string" ? req.query.voted.toUpperCase() : "ALL";
  const year = typeof req.query.year === "string" ? req.query.year.trim().toUpperCase() : "ALL";

  const isSuperAdmin = req.mongoUser!.role === "SUPER_ADMIN";
  if (
    !isSuperAdmin &&
    (adminPermission !== null ||
      (roles !== null && ([...roles].some((role) => !isVoterRole(role)))))
  ) {
    throw new HttpError(403, "Insufficient permissions");
  }

  const mongoFilter: Record<string, unknown> = {};
  if (!isSuperAdmin) {
    mongoFilter.role = roles
      ? { $in: [...roles] }
      : { $in: ["STUDENT", "STAFF"] };
  } else if (roles) {
    mongoFilter.role = { $in: [...roles] };
  }
  if (adminPermission !== null) {
    mongoFilter.role = "ADMIN";
    mongoFilter.adminPermission = adminPermission;
  }
  if (status !== "ALL") {
    mongoFilter.status = status;
  }

  const [users, majors, s1Session, s2Session, votingCodes] = await Promise.all([
    UserModel.find(mongoFilter).select("-passwordHash").sort({ role: 1, createdAt: -1 }).lean<IUser[]>(),
    MajorModel.find().lean<IMajor[]>(),
    VotingSessionModel.findOne({ electionMode: "BY_MAJOR" }).sort({ createdAt: -1 }).lean(),
    VotingSessionModel.findOne({ electionMode: "WHOLE" }).sort({ createdAt: -1 }).lean(),
    VotingCodeModel.find({}, { userId: 1, codeHint: 1, status: 1, generatedAt: 1 }).lean<
      Array<Pick<IVotingCode, "userId" | "codeHint" | "status" | "generatedAt">>
    >(),
  ]);

  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
  const codeMap = new Map(votingCodes.map((c) => [c.userId.toString(), c]));
  const [s1Parts, s2Parts] = await Promise.all([
    s1Session
      ? ParticipationModel.find({ sessionId: s1Session._id }, { voterId: 1 }).lean()
      : Promise.resolve([]),
    s2Session
      ? ParticipationModel.find({ sessionId: s2Session._id }, { voterId: 1 }).lean()
      : Promise.resolve([]),
  ]);
  const s1Set = new Set(s1Parts.map((p) => p.voterId.toString()));
  const s2Set = new Set(s2Parts.map((p) => p.voterId.toString()));

  const rows = users
    .filter((u) => isSuperAdmin || isVoterRole(u.role))
    .map((u) => {
      const major = u.majorId ? majorMap.get(u.majorId.toString()) : undefined;
      const code = codeMap.get(u._id.toString());
      const isStudent = u.role === "STUDENT";
      const isVoter = isVoterRole(u.role);
      const s1Voted = isStudent && s1Session ? s1Set.has(u._id.toString()) : null;
      const s2Voted = isVoter && s2Session ? s2Set.has(u._id.toString()) : null;
      return {
        ...toMongoSafeUser(u),
        majorName:
          major?.name ??
          (u.role === "STUDENT"
            ? "Unassigned"
            : u.role === "STAFF"
              ? u.departmentName ?? "Staff"
              : "Administration"),
        majorCode: major?.code ?? "—",
        s1Voted,
        s2Voted,
        hasVotingCode: isStudent ? Boolean(code && code.status === "ACTIVE") : null,
        votingCodeHint: isStudent && code?.status === "ACTIVE" ? code.codeHint : null,
      };
    })
    .filter((r) => {
      if (search) {
        const haystacks = [
          r.name,
          r.email ?? "",
          r.rollNumber ?? "",
          r.departmentName ?? "",
          r.position ?? "",
        ];
        if (!haystacks.some((value) => value.toLowerCase().includes(search))) {
          return false;
        }
      }
      if (roles !== null && !roles.has(r.role)) return false;
      if (adminPermission !== null && (r.role !== "ADMIN" || r.adminPermission !== adminPermission)) {
        return false;
      }
      if (status !== "ALL" && r.status !== status) return false;
      if (year && year !== "ALL") {
        const studentYear = extractYearFromRollNumber(r.rollNumber);
        if (year === "UNKNOWN" && studentYear !== null) return false;
        if (year !== "UNKNOWN" && studentYear !== year) return false;
      }
      if (voted === "VOTED" && !(r.s1Voted || r.s2Voted)) return false;
      if (voted === "NOT_VOTED" && (r.s1Voted || r.s2Voted || !isVoterRole(r.role))) return false;
      return true;
    });

  res.json({ success: true, users: rows, total: rows.length });
};

export const getUser: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, "Invalid user ID");
  const user = await UserModel.findById(req.params.id).lean<IUser | null>();
  if (!user) throw new HttpError(404, "User not found");
  if (req.mongoUser!.role !== "SUPER_ADMIN" && !isVoterRole(user.role)) {
    throw new HttpError(403, "Insufficient permissions");
  }
  res.json({ success: true, user: toMongoSafeUser(user) });
};

export const createUser: RequestHandler = async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid user details");
  }

  assertCanManageUser({
    actorRole: req.mongoUser!.role,
    actorId: req.mongoUser!.id,
    actorAdminPermission: req.mongoUser!.adminPermission,
    targetRole: parsed.data.role,
    action: "create",
  });

  const data = parsed.data;
  let rollNumber: string | null = null;
  let studentRecordId: mongoose.Types.ObjectId | null = null;
  let majorId: mongoose.Types.ObjectId | null = null;
  let majorDocForRoster: { _id: mongoose.Types.ObjectId; code: string; name: string } | null = null;
  let departmentName: string | null = null;
  let position: string | null = null;
  let adminPermission: AdminPermission | null = null;
  let email: string | null = null;
  let normalizedAdminName: string | null = null;
  let passwordHash: string | null = null;
  let status: "ACTIVE" | "PENDING" | "SUSPENDED" = "ACTIVE";
  const newUserId = new mongoose.Types.ObjectId();
  let claimedExistingRosterId: mongoose.Types.ObjectId | null = null;
  let createdRosterId: mongoose.Types.ObjectId | null = null;

  let storedName = data.name.trim();
  if (data.role === "STUDENT") {
    email = normalizeEmail(data.email);
    rollNumber = normalizeRollNumber(data.rollNumber.replace(/\s+/g, " "));
    passwordHash = await hashPassword(data.password);
    if (data.majorId) {
      if (!mongoose.isValidObjectId(data.majorId)) throw new HttpError(400, "Invalid major ID");
      const major = await MajorModel.findById(data.majorId).lean<IMajor | null>();
      if (!major) throw new HttpError(400, "Major not found");
      majorId = major._id;
      majorDocForRoster = { _id: major._id, code: major.code, name: major.name };
    }
    const existingRecord = await StudentRecordModel.findOne({ rollNumber }).lean<IStudentRecord | null>();
    if (existingRecord) {
      if (existingRecord.registeredUserId !== null) {
        throw new HttpError(409, "A student account is already registered for this roll number");
      }
      if (existingRecord.email && existingRecord.email !== email) {
        throw new HttpError(
          409,
          "Email does not match the imported student roster record for this roll number",
        );
      }
      const claimed = await StudentRecordModel.findOneAndUpdate(
        { _id: existingRecord._id, registeredUserId: null },
        { $set: { registeredUserId: newUserId, registeredAt: new Date() } },
        { new: true },
      );
      if (!claimed) {
        throw new HttpError(409, "A student account is already registered for this roll number");
      }
      claimedExistingRosterId = existingRecord._id;
      studentRecordId = existingRecord._id;
      if (!majorId) majorId = existingRecord.majorId;
    } else if (majorDocForRoster) {
      try {
        const rosterDoc = await StudentRecordModel.create({
          rollNumber,
          name: storedName,
          normalizedName: normalizeStudentNameForMatch(storedName),
          email,
          majorId: majorDocForRoster._id,
          majorCode: majorDocForRoster.code,
          majorName: majorDocForRoster.name,
          yearLabel: extractYearFromRollNumber(rollNumber),
          status: "ACTIVE",
          sourceFilename: "manual-admin-entry",
          importedBy: new mongoose.Types.ObjectId(req.mongoUser!.id),
          registeredUserId: newUserId,
          registeredAt: new Date(),
        });
        createdRosterId = rosterDoc._id;
        studentRecordId = rosterDoc._id;
      } catch (error) {
        if (isMongoDuplicateError(error)) {
          throw new HttpError(409, "A student roster record with this email or roll number already exists");
        }
        throw error;
      }
    }
  } else if (data.role === "STAFF") {
    storedName = normalizeStoredAdminName(data.name);
    departmentName = normalizeStoredAdminName(data.departmentName);
    const conflict = await UserModel.exists({
      role: "STAFF",
      name: new RegExp(`^${escapeRegex(storedName)}$`, "i"),
      departmentName: new RegExp(`^${escapeRegex(departmentName)}$`, "i"),
    });
    if (conflict) {
      throw new HttpError(409, "A teacher with this name already exists in that department");
    }
    position = normalizeOptionalText(data.position);
    email = data.email ? normalizeEmail(data.email) : null;
    passwordHash = data.password ? await hashPassword(data.password) : null;
    status = data.status ?? "ACTIVE";
  } else if (data.role === "ADMIN" || data.role === "SUPER_ADMIN") {
    storedName = normalizeStoredAdminName(data.name);
    normalizedAdminName = normalizeAdminName(storedName);
    const conflict = await UserModel.exists({
      role: { $in: ["ADMIN", "SUPER_ADMIN"] },
      $or: [
        { normalizedAdminName },
        { name: new RegExp(`^${escapeRegex(storedName)}$`, "i") },
      ],
    });
    if (conflict) {
      throw new HttpError(409, "An administrator account with this name already exists");
    }
    email = data.email ? normalizeEmail(data.email) : null;
    passwordHash = await hashPassword(data.password);
    if (data.role === "ADMIN") {
      adminPermission = data.adminPermission;
    }
  }

  try {
    const doc = await UserModel.create({
      _id: newUserId,
      name: storedName,
      normalizedAdminName,
      email,
      rollNumber,
      studentRecordId,
      majorId,
      departmentName,
      position,
      role: data.role,
      adminPermission,
      passwordHash,
      emailVerified: false,
      status,
    });
    const subtitleDetail =
      data.role === "STAFF"
        ? departmentName ?? (email ?? "")
        : email ?? (data.role === "ADMIN" ? (adminPermission === "READ" ? "Admin" : "Super Admin") : "Super Admin");
    await ActivityLogModel.create({
      kind: "USER_CREATED",
      title: `${ROLE_LABELS[data.role]}${data.role === "ADMIN" ? ` (${adminPermission === "READ" ? "Admin" : "Super Admin"})` : ""} account created`,
      subtitle: subtitleDetail ? `${storedName} (${subtitleDetail})` : storedName,
      sessionId: null,
      at: new Date(),
    });
    res.status(201).json({ success: true, user: toMongoSafeUser(doc.toObject() as IUser) });
  } catch (error) {
    if (claimedExistingRosterId) {
      await StudentRecordModel.updateOne(
        { _id: claimedExistingRosterId, registeredUserId: newUserId },
        { $set: { registeredUserId: null, registeredAt: null } },
      ).catch(() => undefined);
    }
    if (createdRosterId) {
      await StudentRecordModel.findByIdAndDelete(createdRosterId).catch(() => undefined);
    }
    if (isMongoDuplicateError(error)) {
      throw new HttpError(
        409,
        data.role === "STUDENT"
          ? "Email or roll number already exists"
          : data.role === "ADMIN" || data.role === "SUPER_ADMIN"
            ? "An administrator account with this name or email already exists"
            : "Email already exists",
      );
    }
    throw error;
  }
};

export const updateUser: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, "Invalid user ID");
  const parsed = patchUserSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Invalid user update payload");
  }
  const user = await UserModel.findById(req.params.id);
  if (!user) throw new HttpError(404, "User not found");

  const nextRole: AppRole =
    parsed.data.role !== undefined && user.role !== "SUPER_ADMIN" ? parsed.data.role : user.role;

  assertCanManageUser({
    actorRole: req.mongoUser!.role,
    actorId: req.mongoUser!.id,
    actorAdminPermission: req.mongoUser!.adminPermission,
    targetRole: user.role,
    ...(parsed.data.role !== undefined ? { nextRole } : {}),
    targetId: user._id.toString(),
    action: "update",
  });

  if (user.role === "SUPER_ADMIN") {
    if (parsed.data.role !== undefined && parsed.data.role !== "SUPER_ADMIN") {
      throw new HttpError(403, "Super Admin role cannot be changed");
    }
    if (parsed.data.adminPermission !== undefined && parsed.data.adminPermission !== null) {
      throw new HttpError(403, "Super Admin accounts always have full access");
    }
    if (parsed.data.status !== undefined && parsed.data.status !== user.status) {
      throw new HttpError(403, "Super Admin accounts cannot be suspended or deactivated");
    }
  }

  if (parsed.data.name !== undefined) user.name = parsed.data.name.trim();
  if (parsed.data.email !== undefined) {
    const normalizedOpt = normalizeOptionalText(parsed.data.email);
    if (nextRole === "STUDENT" && !normalizedOpt) {
      throw new HttpError(400, "Email is required for student accounts");
    }
    user.email = normalizedOpt ? normalizeEmail(normalizedOpt) : null;
  }
  if (parsed.data.status !== undefined && user.role !== "SUPER_ADMIN") user.status = parsed.data.status;
  if (parsed.data.emailVerified !== undefined) {
    user.emailVerified = parsed.data.emailVerified;
    user.emailVerifiedAt = parsed.data.emailVerified ? new Date() : null;
  }

  const previousRole = user.role;
  user.role = nextRole;

  if (nextRole === "STUDENT") {
    if (!user.email) {
      throw new HttpError(400, "Email is required for student accounts");
    }
    const nextRoll =
      parsed.data.rollNumber !== undefined
        ? normalizeOptionalText(parsed.data.rollNumber)
        : user.rollNumber;
    if (!nextRoll) {
      throw new HttpError(400, "Roll number is required for student accounts");
    }
    user.rollNumber = normalizeRollNumber(nextRoll);
    if (parsed.data.majorId !== undefined) {
      if (parsed.data.majorId) {
        if (!mongoose.isValidObjectId(parsed.data.majorId)) throw new HttpError(400, "Invalid major ID");
        const major = await MajorModel.findById(parsed.data.majorId).lean();
        if (!major) throw new HttpError(400, "Major not found");
        user.majorId = major._id;
      } else {
        user.majorId = null;
      }
    }
    user.normalizedAdminName = null;
    user.departmentName = null;
    user.position = null;
    user.adminPermission = null;
  } else if (nextRole === "STAFF") {
    const rawDepartment =
      parsed.data.departmentName !== undefined
        ? normalizeOptionalText(parsed.data.departmentName)
        : user.departmentName;
    if (!rawDepartment) {
      throw new HttpError(400, "Department is required for teacher client accounts");
    }
    const nextDepartment = normalizeStoredAdminName(rawDepartment);
    const nextName = normalizeStoredAdminName(user.name);
    const conflict = await UserModel.exists({
      _id: { $ne: user._id },
      role: "STAFF",
      name: new RegExp(`^${escapeRegex(nextName)}$`, "i"),
      departmentName: new RegExp(`^${escapeRegex(nextDepartment)}$`, "i"),
    });
    if (conflict) {
      throw new HttpError(409, "A teacher with this name already exists in that department");
    }
    const nextPosition =
      parsed.data.position !== undefined
        ? normalizeOptionalText(parsed.data.position)
        : user.position;
    user.name = nextName;
    user.departmentName = nextDepartment;
    user.position = nextPosition;
    user.normalizedAdminName = null;
    user.rollNumber = null;
    user.majorId = null;
    user.adminPermission = null;
  } else if (nextRole === "ADMIN") {
    const trimmedName = normalizeStoredAdminName(user.name);
    const normalizedAdminName = normalizeAdminName(trimmedName);
    const conflict = await UserModel.exists({
      _id: { $ne: user._id },
      role: { $in: ["ADMIN", "SUPER_ADMIN"] },
      $or: [
        { normalizedAdminName },
        { name: new RegExp(`^${escapeRegex(trimmedName)}$`, "i") },
      ],
    });
    if (conflict) {
      throw new HttpError(409, "An administrator account with this name already exists");
    }
    let nextPerm: AdminPermission | null;
    if (parsed.data.adminPermission !== undefined) {
      nextPerm = parsed.data.adminPermission;
    } else if (previousRole === "ADMIN") {
      nextPerm = user.adminPermission ?? "READ";
    } else {
      throw new HttpError(400, "Admin permission must be explicitly set to READ or READ_WRITE");
    }
    if (nextPerm !== "READ" && nextPerm !== "READ_WRITE") {
      throw new HttpError(400, "Admin permission must be READ or READ_WRITE");
    }
    user.name = trimmedName;
    user.normalizedAdminName = normalizedAdminName;
    user.adminPermission = nextPerm;
    user.rollNumber = null;
    user.majorId = null;
    user.departmentName = null;
    user.position = null;
  } else {
    const trimmedName = normalizeStoredAdminName(user.name);
    const normalizedAdminName = normalizeAdminName(trimmedName);
    const conflict = await UserModel.exists({
      _id: { $ne: user._id },
      role: { $in: ["ADMIN", "SUPER_ADMIN"] },
      $or: [
        { normalizedAdminName },
        { name: new RegExp(`^${escapeRegex(trimmedName)}$`, "i") },
      ],
    });
    if (conflict) {
      throw new HttpError(409, "An administrator account with this name already exists");
    }
    user.name = trimmedName;
    user.normalizedAdminName = normalizedAdminName;
    user.rollNumber = null;
    user.majorId = null;
    user.departmentName = null;
    user.position = null;
    user.adminPermission = null;
  }

  if (nextRole === "STUDENT" && user.studentRecordId) {
    const conflictingRoster = await StudentRecordModel.exists({
      _id: { $ne: user.studentRecordId },
      $or: [
        ...(user.rollNumber ? [{ rollNumber: user.rollNumber }] : []),
        ...(user.email ? [{ email: user.email }] : []),
      ],
    });
    if (conflictingRoster) {
      throw new HttpError(
        409,
        "Another student roster record already uses this roll number or email",
      );
    }
  }

  try {
    await user.save();
  } catch (error) {
    if (isMongoDuplicateError(error)) {
      throw new HttpError(
        409,
        nextRole === "STUDENT"
          ? "Email or roll number already exists"
          : nextRole === "ADMIN" || nextRole === "SUPER_ADMIN"
            ? "An administrator account with this name or email already exists"
            : "Email already exists",
      );
    }
    throw error;
  }

  if (user.status === "SUSPENDED" || user.status === "PENDING") {
    await AuthSessionModel.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  }
  if (nextRole === "STUDENT" && user.studentRecordId) {
    const rosterUpdate: Record<string, unknown> = {
      name: user.name,
      normalizedName: normalizeStudentNameForMatch(user.name),
      rollNumber: user.rollNumber,
      email: user.email,
      yearLabel: extractYearFromRollNumber(user.rollNumber),
    };
    if (user.majorId) {
      const m = await MajorModel.findById(user.majorId).lean<IMajor | null>();
      if (m) {
        rosterUpdate.majorId = m._id;
        rosterUpdate.majorCode = m.code;
        rosterUpdate.majorName = m.name;
      }
    }
    await StudentRecordModel.updateOne(
      { _id: user.studentRecordId, registeredUserId: user._id },
      { $set: rosterUpdate },
    );
  }
  if (nextRole === "ADMIN" || nextRole === "SUPER_ADMIN" || previousRole === "ADMIN" || previousRole === "SUPER_ADMIN") {
    const accessLabel = adminAccountLabel(nextRole, user.adminPermission);
    await ActivityLogModel.create({
      kind: "USER_UPDATED",
      title: `${ROLE_LABELS[nextRole]} account updated`,
      subtitle: `${user.name} (${accessLabel} · ${user.status.charAt(0) + user.status.slice(1).toLowerCase()})`,
      sessionId: null,
      at: new Date(),
    });
  }
  res.json({ success: true, user: toMongoSafeUser(user.toObject() as IUser) });
};

export const resetUserPassword: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, "Invalid user ID");
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Password must be at least 6 characters");
  const user = await UserModel.findById(req.params.id);
  if (!user) throw new HttpError(404, "User not found");
  assertCanManageUser({
    actorRole: req.mongoUser!.role,
    actorId: req.mongoUser!.id,
    actorAdminPermission: req.mongoUser!.adminPermission,
    targetRole: user.role,
    targetId: user._id.toString(),
    action: "reset-password",
  });
  user.passwordHash = await hashPassword(parsed.data.password);
  await user.save();
  await AuthSessionModel.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
    await ActivityLogModel.create({
      kind: "USER_PASSWORD_RESET",
      title: `${ROLE_LABELS[user.role]} password reset`,
      subtitle: user.name,
      sessionId: null,
      at: new Date(),
    });
  }
  res.json({ success: true, message: "Password reset and active refresh sessions revoked" });
};

export const deleteUser: RequestHandler = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(400, "Invalid user ID");
  const user = await UserModel.findById(req.params.id).lean<IUser | null>();
  if (!user) throw new HttpError(404, "User not found");
  assertCanManageUser({
    actorRole: req.mongoUser!.role,
    actorId: req.mongoUser!.id,
    actorAdminPermission: req.mongoUser!.adminPermission,
    targetRole: user.role,
    targetId: user._id.toString(),
    action: "delete",
  });
  const [voted, codeUsed] = await Promise.all([
    ParticipationModel.exists({ voterId: user._id }),
    VotingCodeUsageModel.exists({ userId: user._id }),
  ]);
  if (voted || codeUsed) {
    throw new HttpError(409, "User has recorded voting participation; suspend instead of deleting");
  }
  await Promise.all([
    AuthSessionModel.deleteMany({ userId: user._id }),
    VotingCodeModel.deleteMany({ userId: user._id }),
    StudentRecordModel.updateMany(
      { registeredUserId: user._id },
      { $set: { registeredUserId: null, registeredAt: null } },
    ),
  ]);
  await UserModel.findByIdAndDelete(user._id);
  if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
    await ActivityLogModel.create({
      kind: "USER_DELETED",
      title: `${ROLE_LABELS[user.role]} account deleted`,
      subtitle: user.name,
      sessionId: null,
      at: new Date(),
    });
  }
  res.json({ success: true, deleted: true });
};

const TEACHER_BATCH_TTL_MS = 30 * 60_000;

interface TeacherImportBatch {
  actorId: string;
  filename: string;
  createdAt: number;
  rows: TeacherRecordInput[];
}

const teacherImportBatches = new Map<string, TeacherImportBatch>();

function pruneExpiredTeacherBatches() {
  const cutoff = Date.now() - TEACHER_BATCH_TTL_MS;
  for (const [id, batch] of teacherImportBatches.entries()) {
    if (batch.createdAt < cutoff) teacherImportBatches.delete(id);
  }
}

export function storeTeacherImportBatch(input: Omit<TeacherImportBatch, "createdAt">): string {
  pruneExpiredTeacherBatches();
  const batchId = new mongoose.Types.ObjectId().toString();
  teacherImportBatches.set(batchId, { ...input, createdAt: Date.now() });
  return batchId;
}

export function deleteTeacherImportBatch(batchId: string): void {
  teacherImportBatches.delete(batchId);
}

const teacherCsvMultipart = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 },
}).single("file");

export const uploadTeacherCsv: RequestHandler = (req, res, next) => {
  teacherCsvMultipart(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof MulterError && err.code === "LIMIT_FILE_SIZE") {
      return next(new HttpError(413, "Teacher CSV file must be 2 MB or smaller"));
    }
    next(new HttpError(400, "Upload a single CSV file in the file field"));
  });
};

const confirmTeacherImportSchema = z
  .object({
    batchId: z.string().trim().min(1, "Missing CSV import preview batchId"),
  })
  .strict();

export const previewTeacherImport: RequestHandler = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a CSV file to preview");
  if (extname(file.originalname).toLowerCase() !== ".csv") {
    throw new HttpError(415, "Only .csv files are accepted");
  }

  const existingStaff = await UserModel.find(
    { role: "STAFF" },
    { name: 1, departmentName: 1 },
  ).lean<Array<{ name: string; departmentName: string | null }>>();
  const existingKeys = new Set(
    existingStaff
      .filter((u) => Boolean(u.departmentName))
      .map((u) => buildTeacherKey(u.name, u.departmentName!)),
  );

  let preview;
  try {
    preview = parseTeacherCsv(file.buffer, existingKeys, file.originalname);
  } catch (error) {
    if (error instanceof TeacherCsvValidationError) {
      throw new HttpError(400, error.message);
    }
    throw error;
  }

  const batchId =
    preview.normalizedRecords.length > 0
      ? storeTeacherImportBatch({
          actorId: req.mongoUser!.id,
          filename: preview.filename,
          rows: preview.normalizedRecords,
        })
      : "";

  const { normalizedRecords: _omit, ...publicPreview } = preview;
  void _omit;

  res.json({
    success: true,
    preview: {
      batchId,
      ...publicPreview,
    },
  });
};

export const confirmTeacherImport: RequestHandler = async (req, res) => {
  const parsed = confirmTeacherImportSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues[0]?.message ?? "Missing CSV import preview batchId");
  }
  pruneExpiredTeacherBatches();
  const batch = teacherImportBatches.get(parsed.data.batchId);
  if (!batch || batch.actorId !== req.mongoUser!.id) {
    throw new HttpError(404, "Teacher CSV preview expired or not found; re-upload the CSV");
  }

  const existingStaff = await UserModel.find(
    { role: "STAFF" },
    { name: 1, departmentName: 1 },
  ).lean<Array<{ name: string; departmentName: string | null }>>();
  const existingKeys = new Set(
    existingStaff
      .filter((u) => Boolean(u.departmentName))
      .map((u) => buildTeacherKey(u.name, u.departmentName!)),
  );

  const toInsert: Array<{
    name: string;
    normalizedAdminName: null;
    email: null;
    emailVerified: false;
    rollNumber: null;
    studentRecordId: null;
    majorId: null;
    departmentName: string;
    position: null;
    passwordHash: null;
    role: "STAFF";
    adminPermission: null;
    status: "ACTIVE";
  }> = [];
  let skippedCount = 0;

  for (const row of batch.rows) {
    const key = buildTeacherKey(row.name, row.departmentName);
    if (existingKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    existingKeys.add(key);
    toInsert.push({
      name: row.name,
      normalizedAdminName: null,
      email: null,
      emailVerified: false,
      rollNumber: null,
      studentRecordId: null,
      majorId: null,
      departmentName: row.departmentName,
      position: null,
      passwordHash: null,
      role: "STAFF",
      adminPermission: null,
      status: "ACTIVE",
    });
  }

  if (toInsert.length > 0) {
    await UserModel.insertMany(toInsert);
    await ActivityLogModel.create({
      kind: "TEACHERS_IMPORTED",
      title: `Imported ${toInsert.length} teacher${toInsert.length === 1 ? "" : "s"} from CSV`,
      subtitle: `${batch.filename}${skippedCount > 0 ? ` · ${skippedCount} skipped` : ""}`,
      sessionId: null,
      at: new Date(),
    });
  }

  deleteTeacherImportBatch(parsed.data.batchId);

  res.status(201).json({
    success: true,
    importedCount: toInsert.length,
    skippedCount,
  });
};
