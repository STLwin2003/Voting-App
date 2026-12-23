import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { toMongoSafeUser } from "../middleware/auth.middleware.js";
import {
  ActivityLogModel,
  AuthSessionModel,
  MajorModel,
  ParticipationModel,
  UserModel,
  VotingSessionModel,
  type AdminPermission,
  type AppRole,
  type IMajor,
  type IUser,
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
import { HttpError } from "../utils/http-error.js";
import { hashPassword } from "../utils/password.js";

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

const optionalPasswordSchema = z
  .union([z.string().min(6, "Password must be at least 6 characters").max(128), z.literal(""), z.null()])
  .optional()
  .transform((value) => (typeof value === "string" && value.length > 0 ? value : null));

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
      password: optionalPasswordSchema,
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
  return adminPermission === "READ_WRITE" ? "Read and Write" : "Read Only";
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

  const [users, majors, s1Session, s2Session] = await Promise.all([
    UserModel.find().sort({ role: 1, createdAt: -1 }).lean<IUser[]>(),
    MajorModel.find().lean<IMajor[]>(),
    VotingSessionModel.findOne({ electionMode: "BY_MAJOR" }).sort({ createdAt: -1 }).lean(),
    VotingSessionModel.findOne({ electionMode: "WHOLE" }).sort({ createdAt: -1 }).lean(),
  ]);

  const majorMap = new Map(majors.map((m) => [m._id.toString(), m]));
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
  let majorId: mongoose.Types.ObjectId | null = null;
  let departmentName: string | null = null;
  let position: string | null = null;
  let adminPermission: AdminPermission | null = null;
  let email: string | null = null;
  let normalizedAdminName: string | null = null;
  let passwordHash: string | null = null;
  let status: "ACTIVE" | "PENDING" | "SUSPENDED" = "ACTIVE";

  let storedName = data.name.trim();
  if (data.role === "STUDENT") {
    email = normalizeEmail(data.email);
    rollNumber = normalizeRollNumber(data.rollNumber);
    passwordHash = await hashPassword(data.password);
    if (data.majorId) {
      if (!mongoose.isValidObjectId(data.majorId)) throw new HttpError(400, "Invalid major ID");
      const major = await MajorModel.findById(data.majorId).lean();
      if (!major) throw new HttpError(400, "Major not found");
      majorId = major._id;
    }
  } else if (data.role === "STAFF") {
    departmentName = data.departmentName.trim();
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
      name: storedName,
      normalizedAdminName,
      email,
      rollNumber,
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
        : email ?? (data.role === "ADMIN" ? (adminPermission === "READ" ? "Read Only" : "Read and Write") : "Super Admin");
    await ActivityLogModel.create({
      kind: "USER_CREATED",
      title: `${ROLE_LABELS[data.role]}${data.role === "ADMIN" ? ` (${adminPermission === "READ" ? "Read Only" : "Read/Write"})` : ""} account created`,
      subtitle: subtitleDetail ? `${storedName} (${subtitleDetail})` : storedName,
      sessionId: null,
      at: new Date(),
    });
    res.status(201).json({ success: true, user: toMongoSafeUser(doc.toObject() as IUser) });
  } catch (error) {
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
    const nextDepartment =
      parsed.data.departmentName !== undefined
        ? normalizeOptionalText(parsed.data.departmentName)
        : user.departmentName;
    if (!nextDepartment) {
      throw new HttpError(400, "Department is required for teacher client accounts");
    }
    const nextPosition =
      parsed.data.position !== undefined
        ? normalizeOptionalText(parsed.data.position)
        : user.position;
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
  const voted = await ParticipationModel.exists({ voterId: user._id });
  if (voted) {
    throw new HttpError(409, "User has recorded voting participation; suspend instead of deleting");
  }
  await AuthSessionModel.deleteMany({ userId: user._id });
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
