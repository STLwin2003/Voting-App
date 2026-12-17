import type { AuthEnvironment } from "../../config/env.js";
export interface SafeUser {
  id: string;
  name: string;
  majorId: string;
  rollNumber: string;
  role: AuthRole;
  status: "ACTIVE" | "SUSPENDED";
}

export function toSafeUser(user: UserRecord): SafeUser {
  return {
    id: user.id,
    name: user.name,
    majorId: user.majorId,
    rollNumber: user.rollNumber,
    role: user.role,
    status: user.status,
  };
}

export interface AuthRepository {
  findActiveMajor(id: string): Promise<{ id: string; name: string } | null>;
  listActiveMajors(): Promise<Array<{ id: string; name: string; code: string }>>;
  findUserByRollNumber(rollNumber: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  createStudent(input: NewStudent): Promise<UserRecord>;
  createSession(input: NewSession): Promise<void>;
  rotateSession(
    input: RotateSession,
  ): Promise<RotateSessionResult>;
  revokeSession(refreshTokenHash: string, revokedAt: Date): Promise<void>;
}

export type AuthRole = "STUDENT" | "ADMIN" | "SUPER_ADMIN";

export interface UserRecord {
  id: string;
  name: string;
  majorId: string;
  rollNumber: string;
  passwordHash: string;
  role: AuthRole;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: Date;
  updatedAt: Date;
}

export interface NewStudent {
  name: string;
  majorId: string;
  rollNumber: string;
  passwordHash: string;
}

export interface NewSession {
  userId: string;
  familyId: string;
  refreshTokenHash: string;
  expiresAt: Date;
}

export interface RotateSession {
  refreshTokenHash: string;
  newRefreshTokenHash: string;
  expiresAt: Date;
  now: Date;
}

export type RotateSessionResult =
  | { kind: "rotated"; user: UserRecord }
  | { kind: "missing" | "reused" | "expired" | "inactive" };

export interface AuthServiceDependencies {
  repository: AuthRepository;
  getConfig: () => AuthEnvironment;
  hashPassword: (password: string) => Promise<string>;
  verifyPassword: (password: string, hash: string) => Promise<boolean>;
  now?: () => Date;
  createRefreshToken?: () => string;
}
