export type RoundOneResultCategory = "KING" | "QUEEN";
export type RoundOneResultStatus = "READY" | "TIED" | "NO_VOTES" | "CONFIRMED";
export type RoundOneResolutionMethod = "DIRECT" | "TIE_BREAK";

export interface RoundOneResultCandidate {
  contestantId: string;
  bibNumber: string;
  name: string;
  voteCount: number;
}

export interface RoundOneConfirmedWinner {
  id: string;
  contestantId: string;
  resolutionMethod: RoundOneResolutionMethod;
  confirmedBy: string;
  confirmedAt: string;
}

export interface RoundOneResultScope {
  category: RoundOneResultCategory;
  status: RoundOneResultStatus;
  updatedAt: string;
  candidates: RoundOneResultCandidate[];
  winner: RoundOneConfirmedWinner | null;
}

export interface RoundOneMajorResults {
  major: { id: string; name: string };
  categories: RoundOneResultScope[];
}

export interface RoundOneConfirmedWinnerResponse {
  success: true;
  winner: RoundOneConfirmedWinner;
}
