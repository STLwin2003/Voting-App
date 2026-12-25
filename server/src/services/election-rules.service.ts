import { createHash, randomInt } from "node:crypto";
import type {
  AdminPermission,
  AppRole,
  ContestantCategory,
  ElectionMode,
  ResultStatus,
} from "../models/index.js";
import { HttpError } from "../utils/http-error.js";

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeAdminName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export function normalizeRollNumber(raw: string): string {
  return raw.trim().toUpperCase();
}

export function extractYearFromRollNumber(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toUpperCase();
  const dotIndex = trimmed.indexOf(".");
  if (dotIndex <= 0) return null;
  const prefix = trimmed.slice(0, dotIndex).trim();
  return prefix.length > 0 ? prefix : null;
}

export function normalizeOptionalText(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeDepartmentKey(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

export function isStaffAllowedForMajorEvent(
  staffDepartment: string | null | undefined,
  eventStaffDepartment: string | null | undefined,
): boolean {
  const allowed = normalizeDepartmentKey(eventStaffDepartment);
  const voterDept = normalizeDepartmentKey(staffDepartment);
  return Boolean(allowed && voterDept && allowed === voterDept);
}

export function isVoterRole(role: AppRole): boolean {
  return role === "STUDENT" || role === "STAFF";
}

export function isAdminRole(role: AppRole): boolean {
  return role === "ADMIN" || role === "SUPER_ADMIN";
}

export function hasAdminWriteAccess(
  role: AppRole,
  adminPermission: AdminPermission | null | undefined,
): boolean {
  if (role === "SUPER_ADMIN") return true;
  if (role === "ADMIN") return adminPermission === "READ_WRITE";
  return false;
}

export function assertVoterEligibleForSession(
  role: AppRole,
  mode: ElectionMode,
  options?: {
    staffDepartment?: string | null;
    eventStaffDepartment?: string | null;
  },
): void {
  if (!isVoterRole(role)) {
    throw new HttpError(403, "Only student and staff accounts may participate in voting");
  }
  if (role === "STAFF" && mode === "BY_MAJOR") {
    if (
      options?.eventStaffDepartment &&
      isStaffAllowedForMajorEvent(options.staffDepartment, options.eventStaffDepartment)
    ) {
      return;
    }
    throw new HttpError(
      403,
      options?.eventStaffDepartment
        ? "Only staff from the selected department may vote in this major event"
        : "Staff accounts are eligible to vote in WHOLE mode only",
    );
  }
}

export function assertCanManageUser(input: {
  actorRole: AppRole;
  actorId: string;
  actorAdminPermission?: AdminPermission | null;
  targetRole: AppRole;
  nextRole?: AppRole;
  targetId?: string;
  action: "create" | "update" | "reset-password" | "delete";
}): void {
  if (!isAdminRole(input.actorRole)) {
    throw new HttpError(403, "Insufficient permissions");
  }
  if (!hasAdminWriteAccess(input.actorRole, input.actorAdminPermission)) {
    throw new HttpError(403, "Read-only admin accounts cannot perform write actions");
  }
  if (input.action === "delete" && input.targetRole === "SUPER_ADMIN") {
    throw new HttpError(403, "Super Admin accounts cannot be deleted");
  }
  if (input.actorRole === "ADMIN") {
    if (input.targetRole !== "STAFF") {
      throw new HttpError(403, "Admins may only create or manage staff accounts");
    }
    if (input.nextRole && input.nextRole !== "STAFF") {
      throw new HttpError(403, "Admins may not assign or change accounts to non-staff roles");
    }
    return;
  }
  if (
    input.action !== "create" &&
    input.targetRole === "SUPER_ADMIN" &&
    input.targetId &&
    input.targetId !== input.actorId
  ) {
    throw new HttpError(403, "Cannot modify another Super Admin account");
  }
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function generateOtpCode(): string {
  return String(randomInt(100_000, 1_000_000));
}

export function isMongoDuplicateError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

export interface SnapshotCandidateInput {
  contestantId: string;
  majorId: string;
  majorName: string;
  category: ContestantCategory;
  bibNumber: string;
  name: string;
}

export function assertCanActivateMode(input: {
  votingSystemLocked: boolean;
  activeMode: ElectionMode | null;
  activeSessionId: string | null;
  activeSessionName: string | null;
  targetMode: ElectionMode;
  targetSessionId: string;
}): void {
  if (input.votingSystemLocked) {
    throw new HttpError(
      423,
      "The voting system is currently locked by a Super Admin. Unlock it in System Settings before starting or resuming a session.",
    );
  }
  if (input.activeMode && input.activeSessionId !== input.targetSessionId) {
    const label =
      input.activeMode === input.targetMode
        ? `Another ${input.activeMode} session`
        : `${input.activeMode} mode`;
    throw new HttpError(
      409,
      `${label} is currently active (${input.activeSessionName ?? input.activeSessionId}). Complete or cancel the active session before activating a ${input.targetMode} session.`,
    );
  }
}

export function validateBallotSelection(input: {
  mode: ElectionMode;
  voterMajorId: string | null;
  allowStaffByDepartment?: boolean;
  singleTitle?: boolean;
  requireKing?: boolean;
  requireQueen?: boolean;
  kingContestantId?: string | null;
  queenContestantId?: string | null;
  candidates: SnapshotCandidateInput[];
}): {
  king: SnapshotCandidateInput | null;
  queen: SnapshotCandidateInput | null;
  scopeMajorId: string | null;
} {
  const singleTitle = Boolean(input.singleTitle);
  const requireKing = singleTitle ? false : (input.requireKing ?? true);
  const requireQueen = singleTitle ? false : (input.requireQueen ?? true);
  if (!singleTitle && !requireKing && !requireQueen) {
    throw new HttpError(400, "At least one voting category must be enabled");
  }
  const kingId = input.kingContestantId?.trim() || null;
  const queenId = input.queenContestantId?.trim() || null;
  if (singleTitle) {
    if (kingId && queenId) {
      throw new HttpError(400, "Select only one candidate for this single-title ballot");
    }
    if (!kingId && !queenId) {
      throw new HttpError(400, "Please select one candidate");
    }
  }
  if (requireKing && !kingId) {
    throw new HttpError(400, "Selected King candidate is required");
  }
  if (requireQueen && !queenId) {
    throw new HttpError(400, "Selected Queen candidate is required");
  }
  if (kingId && queenId && kingId === queenId) {
    throw new HttpError(400, "King and Queen selections must be distinct candidates");
  }

  const king =
    (requireKing || singleTitle) && kingId
      ? input.candidates.find((c) => c.contestantId === kingId) ?? null
      : null;
  const queen =
    (requireQueen || singleTitle) && queenId
      ? input.candidates.find((c) => c.contestantId === queenId) ?? null
      : null;
  if ((requireKing || (singleTitle && kingId)) && (!king || king.category !== "KING")) {
    throw new HttpError(400, "Selected King candidate is not eligible for this session");
  }
  if ((requireQueen || (singleTitle && queenId)) && (!queen || queen.category !== "QUEEN")) {
    throw new HttpError(400, "Selected Queen candidate is not eligible for this session");
  }
  if (input.mode === "BY_MAJOR") {
    if (input.allowStaffByDepartment) {
      if (king && queen && king.majorId !== queen.majorId) {
        throw new HttpError(
          403,
          "In BY_MAJOR mode, King and Queen selections must belong to the same major",
        );
      }
      return { king, queen, scopeMajorId: (king ?? queen)!.majorId };
    }
    if (!input.voterMajorId) {
      throw new HttpError(403, "Voter must be assigned to a major to vote in BY_MAJOR mode");
    }
    if (
      (king && king.majorId !== input.voterMajorId) ||
      (queen && queen.majorId !== input.voterMajorId)
    ) {
      throw new HttpError(
        403,
        "In BY_MAJOR mode, you may only vote for candidates belonging to your own major",
      );
    }
    return { king, queen, scopeMajorId: input.voterMajorId };
  }
  return { king, queen, scopeMajorId: null };
}

export function rankCandidates(
  items: Array<{ contestantId: string; bibNumber: string; voteCount: number }>,
): {
  status: "NO_VOTES" | "TIED" | "READY";
  tiedLeaderIds: string[];
  ranked: Array<{ contestantId: string; voteCount: number; rank: number | null; isTopTied: boolean }>;
} {
  if (items.length === 0) {
    return { status: "NO_VOTES", tiedLeaderIds: [], ranked: [] };
  }

  const sorted = [...items].sort(
    (a, b) => b.voteCount - a.voteCount || a.bibNumber.localeCompare(b.bibNumber),
  );
  const maxVotes = sorted[0]!.voteCount;
  const tiedLeaderIds =
    maxVotes > 0
      ? sorted.filter((i) => i.voteCount === maxVotes).map((i) => i.contestantId)
      : [];
  const status: "NO_VOTES" | "TIED" | "READY" =
    maxVotes === 0 ? "NO_VOTES" : tiedLeaderIds.length > 1 ? "TIED" : "READY";

  let prevVotes = -1;
  let currentRank = 0;
  const ranked = sorted.map((item, idx) => {
    if (item.voteCount === 0) {
      return {
        contestantId: item.contestantId,
        voteCount: item.voteCount,
        rank: null,
        isTopTied: false,
      };
    }
    if (item.voteCount !== prevVotes) {
      currentRank = idx + 1;
      prevVotes = item.voteCount;
    }
    return {
      contestantId: item.contestantId,
      voteCount: item.voteCount,
      rank: currentRank,
      isTopTied: status === "TIED" && item.voteCount === maxVotes,
    };
  });

  return { status, tiedLeaderIds, ranked };
}

export function assertValidTieOverride(input: {
  actorRole: AppRole;
  scopeStatus: ResultStatus;
  selectedContestantId: string;
  tiedLeaderIds: string[];
  reason: string;
}): string {
  if (input.actorRole !== "SUPER_ADMIN") {
    throw new HttpError(403, "Only a Super Admin may administratively resolve a tied result");
  }
  if (input.scopeStatus !== "TIED") {
    throw new HttpError(409, "Administrative tie override is only available for TIED scopes");
  }
  if (!input.tiedLeaderIds.includes(input.selectedContestantId)) {
    throw new HttpError(400, "Selected winner must be one of the top-tied candidates");
  }
  const trimmed = input.reason.trim();
  if (trimmed.length < 10) {
    throw new HttpError(400, "A written justification of at least 10 characters is mandatory");
  }
  return trimmed;
}
