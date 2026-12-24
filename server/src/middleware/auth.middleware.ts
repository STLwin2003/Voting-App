import type { RequestHandler } from "express";
import { jwtVerify } from "jose";
import { parseAuthEnvironment, type AuthEnvironment } from "../config/env.js";
import { UserModel, type AccountStatus, type AdminPermission, type AppRole, type IUser } from "../models/index.js";
import { hasAdminWriteAccess } from "../services/election-rules.service.js";
import { HttpError } from "../utils/http-error.js";

export interface MongoAuthUser {
  id: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  rollNumber: string | null;
  majorId: string | null;
  departmentName: string | null;
  position: string | null;
  role: AppRole;
  adminPermission: AdminPermission | null;
  displayRole: AppRole;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      mongoUser?: MongoAuthUser;
      requestId?: string;
    }
  }
}

let cachedAuthConfig: { rawSecret: string; issuer: string; audience: string; key: Uint8Array; cfg: AuthEnvironment } | null = null;

function resolveCachedAuthConfig(getConfig: () => AuthEnvironment): { cfg: AuthEnvironment; key: Uint8Array } {
  const cfg = getConfig();
  if (
    cachedAuthConfig &&
    cachedAuthConfig.rawSecret === cfg.jwtAccessSecret &&
    cachedAuthConfig.issuer === cfg.jwtIssuer &&
    cachedAuthConfig.audience === cfg.jwtAudience
  ) {
    return { cfg, key: cachedAuthConfig.key };
  }
  const key = new TextEncoder().encode(cfg.jwtAccessSecret);
  cachedAuthConfig = {
    rawSecret: cfg.jwtAccessSecret,
    issuer: cfg.jwtIssuer,
    audience: cfg.jwtAudience,
    key,
    cfg,
  };
  return { cfg, key };
}

export function toMongoSafeUser(user: IUser): MongoAuthUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email ?? null,
    emailVerified: user.emailVerified,
    rollNumber: user.rollNumber ?? null,
    majorId: user.majorId ? user.majorId.toString() : null,
    departmentName: user.departmentName ?? null,
    position: user.position ?? null,
    role: user.role,
    adminPermission: user.role === "ADMIN" ? (user.adminPermission ?? "READ") : null,
    displayRole: user.role,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export function createMongoAuthenticate(
  getConfig: () => AuthEnvironment = parseAuthEnvironment,
  loadUser: (id: string) => Promise<IUser | null> = (id) =>
    UserModel.findById(id).select("-passwordHash").lean<IUser | null>(),
): RequestHandler {
  let staticCfg: AuthEnvironment | null = null;
  const resolveConfig = () => {
    if (getConfig === parseAuthEnvironment) {
      if (!staticCfg) staticCfg = parseAuthEnvironment();
      return staticCfg;
    }
    return getConfig();
  };
  return async (req, _res, next) => {
    try {
      const header = req.headers.authorization;
      if (!header?.startsWith("Bearer ")) {
        throw new HttpError(401, "Authentication required");
      }
      const token = header.slice("Bearer ".length).trim();
      const { cfg, key } = resolveCachedAuthConfig(resolveConfig);
      const { payload } = await jwtVerify(token, key, {
        issuer: cfg.jwtIssuer,
        audience: cfg.jwtAudience,
      });
      if (!payload.sub) throw new HttpError(401, "Invalid access token");
      const user = await loadUser(payload.sub);
      if (!user || user.status !== "ACTIVE") {
        throw new HttpError(401, "Authentication required");
      }
      req.mongoUser = toMongoSafeUser(user);
      next();
    } catch (error) {
      if (error instanceof HttpError) next(error);
      else next(new HttpError(401, "Invalid or expired access token"));
    }
  };
}

export function mongoAuthorize(...roles: AppRole[]): RequestHandler {
  const allowed = new Set<AppRole>(roles);
  return (req, _res, next) => {
    const user = req.mongoUser;
    if (!user) {
      next(new HttpError(401, "Authentication required"));
      return;
    }
    if (!allowed.has(user.role)) {
      next(new HttpError(403, "Insufficient permissions"));
      return;
    }
    next();
  };
}

export function mongoAuthorizeAdminWrite(): RequestHandler {
  return (req, _res, next) => {
    const user = req.mongoUser;
    if (!user) {
      next(new HttpError(401, "Authentication required"));
      return;
    }
    if (!hasAdminWriteAccess(user.role, user.adminPermission)) {
      next(new HttpError(403, "Read-only admin accounts cannot perform write actions"));
      return;
    }
    next();
  };
}

export const authenticate = createMongoAuthenticate();
export const requireAdmin = [authenticate, mongoAuthorize("ADMIN", "SUPER_ADMIN")];
export const requireAdminWrite = [
  authenticate,
  mongoAuthorize("ADMIN", "SUPER_ADMIN"),
  mongoAuthorizeAdminWrite(),
];
export const requireSuperAdmin = [authenticate, mongoAuthorize("SUPER_ADMIN")];
export const requireVoter = [authenticate, mongoAuthorize("STUDENT", "STAFF")];
