import {
  Candidate,
  Category,
  CreateCandidateInput,
  CreateCategoryInput,
  ElectionSettings,
  VoteRecord,
  VotingState,
} from '../types/voting';
import { INITIAL_VOTING_STATE } from '../data/mockData';

const STORAGE_KEY = 'votehub_state_v1';
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL?.trim() || '';

const isRemoteApiEnabled = (): boolean => Boolean(API_BASE_URL);

function readLocalState(): VotingState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(INITIAL_VOTING_STATE));
      return INITIAL_VOTING_STATE;
    }
    return JSON.parse(raw) as VotingState;
  } catch {
    return INITIAL_VOTING_STATE;
  }
}

function writeLocalState(state: VotingState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
    ...options,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `API request failed with status ${response.status}`);
  }

  return response.json() as Promise<T>;
}

/**
 * Clean API adapter:
 * - If VITE_API_BASE_URL is configured, sends REST calls to your backend.
 * - Otherwise, runs seamlessly with localStorage mock persistence.
 */
export const votingApi = {
  async getVotingState(): Promise<VotingState> {
    if (isRemoteApiEnabled()) {
      return request<VotingState>('/election/state');
    }
    return readLocalState();
  },

  async castVote(params: {
    voterId: string;
    categoryId: string;
    candidateId: string;
  }): Promise<{ state: VotingState; record: VoteRecord }> {
    if (isRemoteApiEnabled()) {
      return request<{ state: VotingState; record: VoteRecord }>('/votes', {
        method: 'POST',
        body: JSON.stringify(params),
      });
    }

    const state = readLocalState();

    if (!state.settings.isVotingOpen) {
      throw new Error('Voting is currently closed.');
    }

    const alreadyVoted = state.voteRecords.some(
      (r) =>
        r.voterId.toLowerCase() === params.voterId.toLowerCase() &&
        r.categoryId === params.categoryId
    );
    if (alreadyVoted) {
      throw new Error('You have already voted in this category.');
    }

    const candidateExists = state.candidates.some(
      (c) => c.id === params.candidateId && c.categoryId === params.categoryId
    );
    if (!candidateExists) {
      throw new Error('Selected candidate was not found.');
    }

    const record: VoteRecord = {
      id: `vote-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      voterId: params.voterId.trim(),
      categoryId: params.categoryId,
      candidateId: params.candidateId,
      timestamp: new Date().toISOString(),
    };

    const updatedState: VotingState = {
      ...state,
      candidates: state.candidates.map((c) =>
        c.id === params.candidateId ? { ...c, votes: c.votes + 1 } : c
      ),
      voteRecords: [record, ...state.voteRecords],
    };

    writeLocalState(updatedState);
    return { state: updatedState, record };
  },

  async addCandidate(input: CreateCandidateInput): Promise<VotingState> {
    if (isRemoteApiEnabled()) {
      return request<VotingState>('/candidates', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }

    const state = readLocalState();
    const newCandidate: Candidate = {
      id: `cand-${Date.now()}`,
      categoryId: input.categoryId,
      code: input.code.trim(),
      name: input.name.trim(),
      subtitle: input.subtitle.trim(),
      bio: input.bio.trim(),
      avatarUrl: input.avatarUrl?.trim() || undefined,
      accentColor: input.accentColor || '#4f46e5',
      votes: 0,
    };

    const updatedState: VotingState = {
      ...state,
      candidates: [...state.candidates, newCandidate],
    };

    writeLocalState(updatedState);
    return updatedState;
  },

  async deleteCandidate(candidateId: string): Promise<VotingState> {
    if (isRemoteApiEnabled()) {
      return request<VotingState>(`/candidates/${candidateId}`, {
        method: 'DELETE',
      });
    }

    const state = readLocalState();
    const updatedState: VotingState = {
      ...state,
      candidates: state.candidates.filter((c) => c.id !== candidateId),
      voteRecords: state.voteRecords.filter((r) => r.candidateId !== candidateId),
    };

    writeLocalState(updatedState);
    return updatedState;
  },

  async addCategory(input: CreateCategoryInput): Promise<VotingState> {
    if (isRemoteApiEnabled()) {
      return request<VotingState>('/categories', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    }

    const state = readLocalState();
    const newCategory: Category = {
      id: `cat-${Date.now()}`,
      title: input.title.trim(),
      description: input.description.trim(),
      maxVotesPerVoter: 1,
    };

    const updatedState: VotingState = {
      ...state,
      categories: [...state.categories, newCategory],
    };

    writeLocalState(updatedState);
    return updatedState;
  },

  async updateSettings(partial: Partial<ElectionSettings>): Promise<VotingState> {
    if (isRemoteApiEnabled()) {
      return request<VotingState>('/election/settings', {
        method: 'PATCH',
        body: JSON.stringify(partial),
      });
    }

    const state = readLocalState();
    const updatedState: VotingState = {
      ...state,
      settings: {
        ...state.settings,
        ...partial,
      },
    };

    writeLocalState(updatedState);
    return updatedState;
  },

  async resetAllVotes(): Promise<VotingState> {
    if (isRemoteApiEnabled()) {
      return request<VotingState>('/election/reset-votes', {
        method: 'POST',
      });
    }

    const state = readLocalState();
    const updatedState: VotingState = {
      ...state,
      candidates: state.candidates.map((c) => ({ ...c, votes: 0 })),
      voteRecords: [],
    };

    writeLocalState(updatedState);
    return updatedState;
  },

  async restoreDemoData(): Promise<VotingState> {
    writeLocalState(INITIAL_VOTING_STATE);
    return INITIAL_VOTING_STATE;
  },
};
