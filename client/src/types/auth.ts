export type UserRole = "STUDENT" | "ADMIN" | "SUPER_ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED";

export interface AuthUser {
  id: string;
  name: string;
  majorId: string;
  rollNumber: string;
  role: UserRole;
  status: UserStatus;
}

export interface MajorOption {
  id: string;
  name: string;
  code: string;
}
