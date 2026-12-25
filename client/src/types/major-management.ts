export type { MajorBadgeColor, MajorBadgeStyle } from "../lib/major-badge";
import type { MajorBadgeStyle } from "../lib/major-badge";

export interface MajorCandidateInput {
  name: string;
  bibNumber: string;
}

export interface MajorCandidateSummary {
  id: string;
  name: string;
  bibNumber: string;
}

export interface ManagedMajor {
  id: string;
  name: string;
  code: string;
  badgeStyle?: MajorBadgeStyle;
  isActive: boolean;
  registeredVoters?: number;
  kingCandidate?: MajorCandidateSummary | null;
  queenCandidate?: MajorCandidateSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface MajorPage {
  majors: ManagedMajor[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export type MajorStatusFilter = "all" | "active" | "inactive";
