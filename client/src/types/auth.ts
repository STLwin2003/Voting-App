import type { MajorBadgeStyle } from "../lib/major-badge";

export type UserRole = "STUDENT" | "STAFF" | "ADMIN" | "SUPER_ADMIN";
export type AdminPermission = "READ" | "READ_WRITE";
export type PublicUserRole = UserRole;
export type UserStatus = "ACTIVE" | "PENDING" | "SUSPENDED";

export interface AuthUser {
  id: string;
  name: string;
  email?: string | null;
  emailVerified?: boolean;
  majorId: string | null;
  rollNumber: string | null;
  departmentName?: string | null;
  position?: string | null;
  role: UserRole;
  adminPermission?: AdminPermission | null;
  displayRole?: PublicUserRole;
  status: UserStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface MajorOption {
  id: string;
  name: string;
  code: string;
  badgeStyle?: MajorBadgeStyle;
}
