import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  CreateCandidateInput,
  CreateCategoryInput,
  ElectionSettings,
  ToastMessage,
  VoterSession,
  VotingState,
} from '../types/voting';
import { votingApi } from '../services/votingApi';

const VOTER_SESSION_KEY = 'votehub_voter_session_v1';

interface VotingContextValue {
  state: VotingState | null;
  loading: boolean;
  voter: VoterSession | null;
  toasts: ToastMessage[];
  loginVoter: (voterId: string, name: string) => void;
  logoutVoter: () => void;
  hasVotedInCategory: (categoryId: string) => boolean;
  getVotedCandidateId: (categoryId: string) => string | undefined;
  castVote: (categoryId: string, candidateId: string) => Promise<boolean>;
  addCandidate: (input: CreateCandidateInput) => Promise<void>;
  deleteCandidate: (candidateId: string) => Promise<void>;
  addCategory: (input: CreateCategoryInput) => Promise<void>;
  updateSettings: (partial: Partial<ElectionSettings>) => Promise<void>;
  resetAllVotes: () => Promise<void>;
  restoreDemoData: () => Promise<void>;
  pushToast: (type: ToastMessage['type'], message: string) => void;
  dismissToast: (id: string) => void;
}

const VotingContext = createContext<VotingContextValue | undefined>(undefined);

export const VotingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<VotingState | null>(null);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [voter, setVoter] = useState<VoterSession | null>(() => {
    try {
      const saved = localStorage.getItem(VOTER_SESSION_KEY);
      return saved ? (JSON.parse(saved) as VoterSession) : null;
    } catch {
      return null;
    }
  });

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (type: ToastMessage['type'], message: string) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev, { id, type, message }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 3600);
    },
    [dismissToast]
  );

  useEffect(() => {
    let mounted = true;
    votingApi
      .getVotingState()
      .then((data) => {
        if (mounted) setState(data);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Failed to load election data.';
        pushToast('error', message);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [pushToast]);

  const loginVoter = useCallback(
    (voterId: string, name: string) => {
      const session: VoterSession = {
        voterId: voterId.trim().toUpperCase(),
        name: name.trim(),
        loggedInAt: new Date().toISOString(),
      };
      localStorage.setItem(VOTER_SESSION_KEY, JSON.stringify(session));
      setVoter(session);
      pushToast('success', `Verified as ${session.name} (${session.voterId})`);
    },
    [pushToast]
  );

  const logoutVoter = useCallback(() => {
    localStorage.removeItem(VOTER_SESSION_KEY);
    setVoter(null);
    pushToast('info', 'Voter session signed out.');
  }, [pushToast]);

  const getVotedCandidateId = useCallback(
    (categoryId: string): string | undefined => {
      if (!state || !voter) return undefined;
      const record = state.voteRecords.find(
        (r) =>
          r.voterId.toLowerCase() === voter.voterId.toLowerCase() &&
          r.categoryId === categoryId
      );
      return record?.candidateId;
    },
    [state, voter]
  );

  const hasVotedInCategory = useCallback(
    (categoryId: string): boolean => Boolean(getVotedCandidateId(categoryId)),
    [getVotedCandidateId]
  );

  const castVote = useCallback(
    async (categoryId: string, candidateId: string): Promise<boolean> => {
      if (!voter) {
        pushToast('error', 'Please verify your Voter ID before voting.');
        return false;
      }

      try {
        const { state: updated } = await votingApi.castVote({
          voterId: voter.voterId,
          categoryId,
          candidateId,
        });
        setState(updated);
        pushToast('success', 'Your vote has been recorded securely!');
        return true;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unable to cast vote.';
        pushToast('error', message);
        return false;
      }
    },
    [voter, pushToast]
  );

  const addCandidate = useCallback(
    async (input: CreateCandidateInput) => {
      try {
        const updated = await votingApi.addCandidate(input);
        setState(updated);
        pushToast('success', `Added candidate "${input.name}".`);
      } catch (err: unknown) {
        pushToast('error', err instanceof Error ? err.message : 'Failed to add candidate.');
      }
    },
    [pushToast]
  );

  const deleteCandidate = useCallback(
    async (candidateId: string) => {
      try {
        const updated = await votingApi.deleteCandidate(candidateId);
        setState(updated);
        pushToast('info', 'Candidate removed.');
      } catch (err: unknown) {
        pushToast('error', err instanceof Error ? err.message : 'Failed to delete candidate.');
      }
    },
    [pushToast]
  );

  const addCategory = useCallback(
    async (input: CreateCategoryInput) => {
      try {
        const updated = await votingApi.addCategory(input);
        setState(updated);
        pushToast('success', `Created category "${input.title}".`);
      } catch (err: unknown) {
        pushToast('error', err instanceof Error ? err.message : 'Failed to create category.');
      }
    },
    [pushToast]
  );

  const updateSettings = useCallback(
    async (partial: Partial<ElectionSettings>) => {
      try {
        const updated = await votingApi.updateSettings(partial);
        setState(updated);
        pushToast('success', 'Election settings updated.');
      } catch (err: unknown) {
        pushToast('error', err instanceof Error ? err.message : 'Failed to update settings.');
      }
    },
    [pushToast]
  );

  const resetAllVotes = useCallback(async () => {
    try {
      const updated = await votingApi.resetAllVotes();
      setState(updated);
      pushToast('info', 'All vote tallies have been reset to zero.');
    } catch (err: unknown) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to reset votes.');
    }
  }, [pushToast]);

  const restoreDemoData = useCallback(async () => {
    const restored = await votingApi.restoreDemoData();
    setState(restored);
    pushToast('info', 'Demo election data restored.');
  }, [pushToast]);

  return (
    <VotingContext.Provider
      value={{
        state,
        loading,
        voter,
        toasts,
        loginVoter,
        logoutVoter,
        hasVotedInCategory,
        getVotedCandidateId,
        castVote,
        addCandidate,
        deleteCandidate,
        addCategory,
        updateSettings,
        resetAllVotes,
        restoreDemoData,
        pushToast,
        dismissToast,
      }}
    >
      {children}
    </VotingContext.Provider>
  );
};

export function useVoting(): VotingContextValue {
  const ctx = useContext(VotingContext);
  if (!ctx) {
    throw new Error('useVoting must be used within a VotingProvider');
  }
  return ctx;
}
