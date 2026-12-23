export type VotingEventStatus = 'open' | 'upcoming' | 'closed';

export type BallotMode = 'major-number' | 'whole-major' | 'custom';

export type CandidateRole = 'king' | 'queen';

export interface VotingEvent {
  id: string;
  title: string;
  description: string;
  status: VotingEventStatus;
  ballotMode: BallotMode;
  closesAt?: string;
  actionLabel?: string;
}

export interface BallotCandidate {
  id: string;
  number: string; // e.g. "#12"
  name: string;
  role: CandidateRole;
}

export interface BallotSelection {
  event: VotingEvent;
  king: BallotCandidate;
  queen: BallotCandidate;
}

export const INITIAL_VOTING_EVENTS: VotingEvent[] = [
  {
    id: 'event-major-kq',
    title: 'Major King & Queen',
    description:
      "Vote for your department's King and Queen representatives using their contestant numbers.",
    status: 'open',
    ballotMode: 'major-number',
    closesAt: new Date(Date.now() + (1 * 3600 + 42 * 60 + 18) * 1000).toISOString(),
    actionLabel: 'Vote Now',
  },
  {
    id: 'event-whole-kq',
    title: 'The Whole King & Queen',
    description:
      'Select the overall university King and Queen across all five engineering majors.',
    status: 'upcoming',
    ballotMode: 'whole-major',
    actionLabel: 'Preview Majors',
  },
];

export const INITIAL_KING_CANDIDATES: BallotCandidate[] = [
  { id: 'king-12', number: '#12', name: 'Htet Aung', role: 'king' },
  { id: 'king-03', number: '#03', name: 'Kyaw Zin', role: 'king' },
  { id: 'king-07', number: '#07', name: 'Min Khant', role: 'king' },
  { id: 'king-15', number: '#15', name: 'Aung Ko', role: 'king' },
];

export const INITIAL_QUEEN_CANDIDATES: BallotCandidate[] = [
  { id: 'queen-19', number: '#19', name: 'Hsu Myat', role: 'queen' },
  { id: 'queen-06', number: '#06', name: 'Nilar Win', role: 'queen' },
  { id: 'queen-11', number: '#11', name: 'May Thu', role: 'queen' },
  { id: 'queen-22', number: '#22', name: 'Ei Mon', role: 'queen' },
];