export type AppTab = 'vote' | 'results' | 'admin';

export interface Category {
  id: string;
  title: string;
  description: string;
  maxVotesPerVoter: number;
}

export interface Candidate {
  id: string;
  categoryId: string;
  code: string;
  name: string;
  subtitle: string;
  bio: string;
  avatarUrl?: string;
  accentColor: string;
  votes: number;
}

export interface ElectionSettings {
  title: string;
  subtitle: string;
  isVotingOpen: boolean;
  showLiveResults: boolean;
  endDate: string; // ISO date string
  totalEligibleVoters: number;
  adminPin: string;
}

export interface VoteRecord {
  id: string;
  voterId: string;
  categoryId: string;
  candidateId: string;
  timestamp: string;
}

export interface VoterSession {
  voterId: string;
  name: string;
  loggedInAt: string;
}

export interface VotingState {
  settings: ElectionSettings;
  categories: Category[];
  candidates: Candidate[];
  voteRecords: VoteRecord[];
}

export interface CreateCandidateInput {
  categoryId: string;
  code: string;
  name: string;
  subtitle: string;
  bio: string;
  avatarUrl?: string;
  accentColor: string;
}

export interface CreateCategoryInput {
  title: string;
  description: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}
