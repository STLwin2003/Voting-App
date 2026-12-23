import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Check, Eye, EyeOff, Lock, Timer } from 'lucide-react';
import type {
  BallotCandidate,
  BallotSelection,
  CandidateRole,
  VotingEvent,
} from '../types/ballot';



interface MajorBallotPageProps {
  event: VotingEvent;
  kingCandidates: BallotCandidate[];
  queenCandidates: BallotCandidate[];
  initialKingId?: string | null;
  initialQueenId?: string | null;
  onBack: () => void;
  onContinue: (selection: BallotSelection) => void;
}

function getRemainingSeconds(closesAt?: string): number {
  if (!closesAt) return 1 * 3600 + 42 * 60 + 18;
  return Math.max(0, Math.floor((new Date(closesAt).getTime() - Date.now()) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = String(Math.floor(safe / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const seconds = String(safe % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

const KingAvatarIcon: React.FC<{ selected: boolean }> = ({ selected }) => (
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <circle
      cx="12"
      cy="12"
      r="8.25"
      stroke={selected ? '#C8A96A' : '#0F172A'}
      strokeWidth="1.75"
    />
    <path
      d="M5.5 9.5C7.2 7.4 9.5 6.3 12 6.3C14.5 6.3 16.8 7.4 18.5 9.5"
      stroke={selected ? '#C8A96A' : '#0F172A'}
      strokeWidth="1.75"
      strokeLinecap="round"
    />
    <path
      d="M8.5 7.2C9.6 8.3 11 8.8 12.6 8.5"
      stroke={selected ? '#C8A96A' : '#0F172A'}
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <circle cx="9.6" cy="12.4" r="1" fill={selected ? '#C8A96A' : '#0F172A'} />
    <circle cx="14.4" cy="12.4" r="1" fill={selected ? '#C8A96A' : '#0F172A'} />
  </svg>
);

const QueenAvatarIcon: React.FC<{ selected: boolean }> = ({ selected }) => (
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <circle
      cx="12"
      cy="12"
      r="6.2"
      stroke={selected ? '#0E172A' : '#5C4110'}
      strokeWidth="1.7"
    />
    <path
      d="M5.8 12.5C5.8 7.5 8.4 5 12 5C15.6 5 18.2 7.5 18.2 12.5C18.2 15.2 19 16.8 19.5 17.5H4.5C5 16.8 5.8 15.2 5.8 12.5Z"
      stroke={selected ? '#0E172A' : '#5C4110'}
      strokeWidth="1.7"
      strokeLinejoin="round"
    />
    <path
      d="M7.5 9.2C9.5 9.2 10.8 8.2 12 6.8C13.2 8.2 14.5 9.2 16.5 9.2"
      stroke={selected ? '#0E172A' : '#5C4110'}
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <circle cx="10" cy="12.6" r="0.95" fill={selected ? '#0E172A' : '#5C4110'} />
    <circle cx="14" cy="12.6" r="0.95" fill={selected ? '#0E172A' : '#5C4110'} />
  </svg>
);

export const MajorBallotPage: React.FC<MajorBallotPageProps> = ({
  event,
  kingCandidates,
  queenCandidates,
  initialKingId = null,
  initialQueenId = null,
  onBack,
  onContinue,
}) => {
  const [activeTab, setActiveTab] = useState<CandidateRole>('king');
  const [selectedKingId, setSelectedKingId] = useState<string | null>(initialKingId);
  const [selectedQueenId, setSelectedQueenId] = useState<string | null>(initialQueenId);
  const [privacyHidden, setPrivacyHidden] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(() =>
    getRemainingSeconds(event.closesAt)
  );

  const autoSwitchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    return () => {
      if (autoSwitchTimerRef.current !== null) {
        window.clearTimeout(autoSwitchTimerRef.current);
      }
    };
  }, []);

  const clearPendingSwitch = () => {
    if (autoSwitchTimerRef.current !== null) {
      window.clearTimeout(autoSwitchTimerRef.current);
      autoSwitchTimerRef.current = null;
    }
  };

  const handleTabChange = (tab: CandidateRole) => {
    clearPendingSwitch();
    setActiveTab(tab);
  };

  const handleSelectCandidate = (candidate: BallotCandidate) => {
    if (candidate.role === 'king') {
      setSelectedKingId(candidate.id);
      clearPendingSwitch();
      autoSwitchTimerRef.current = window.setTimeout(() => {
        setActiveTab('queen');
      }, 300);
    } else {
      setSelectedQueenId(candidate.id);
    }
  };

  const selectedKing =
    kingCandidates.find((c) => c.id === selectedKingId) ?? null;
  const selectedQueen =
    queenCandidates.find((c) => c.id === selectedQueenId) ?? null;

  const canContinue = Boolean(selectedKing && selectedQueen);
  const displayedCandidates =
    activeTab === 'king' ? kingCandidates : queenCandidates;

  const handleContinueClick = () => {
    if (!selectedKing || !selectedQueen) return;
    onContinue({
      event,
      king: selectedKing,
      queen: selectedQueen,
    });
  };

  return (
    <div
      className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 pb-4"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      <div className="w-full max-w-[420px] md:max-w-2xl mx-auto flex-1 flex flex-col">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all shrink-0"
          >
            <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </button>

          <h1 className="text-[18px] sm:text-[20px] font-bold text-[#0F172A] tracking-tight text-center truncate">
            {event.title}
          </h1>

          <button
            type="button"
            onClick={() => setPrivacyHidden((prev) => !prev)}
            aria-label={privacyHidden ? 'Show ballot choices' : 'Hide ballot choices'}
            title={privacyHidden ? 'Privacy mask on' : 'Hide selections from nearby eyes'}
            className={`w-11 h-11 rounded-full border shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center active:scale-95 transition-all shrink-0 ${
              privacyHidden
                ? 'bg-[#0D1629] border-[#0D1629] text-[#C8A96A]'
                : 'bg-white border-[#E6EAF0] text-[#0F172A] hover:border-[#CBD5E1]'
            }`}
          >
            {privacyHidden ? (
              <EyeOff className="w-[18px] h-[18px]" strokeWidth={2} />
            ) : (
              <Eye className="w-[18px] h-[18px]" strokeWidth={2} />
            )}
          </button>
        </header>

        {/* Centered Countdown Pill */}
        <div className="mt-4 flex justify-center">
          <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#FDF4DC] border border-[#E6CA8A]">
            <Timer className="w-4 h-4 text-[#6B4E16] shrink-0" strokeWidth={2} />
            <span className="text-[13px] font-medium text-[#6B4E16]">Time left:</span>
            <span className="text-[15px] font-bold text-[#4A340B] tabular-nums tracking-tight">
              {formatCountdown(secondsLeft)}
            </span>
          </div>
        </div>

        {/* Segmented Control: King / Queen */}
        <div className="mt-5 p-1.5 rounded-2xl bg-[#F2F1EC] border border-[#E6EAF0] grid grid-cols-2 gap-1.5">
          {(['king', 'queen'] as const).map((tab) => {
            const isActive = activeTab === tab;
            const isDone =
              tab === 'king' ? Boolean(selectedKingId) : Boolean(selectedQueenId);

            return (
              <button
                key={tab}
                type="button"
                onClick={() => handleTabChange(tab)}
                className="relative py-3 rounded-xl text-[14px] font-semibold transition-colors focus:outline-none"
              >
                {isActive && (
                  <motion.span
                    layoutId="activeBallotTab"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-xl bg-[#0D1629] shadow-sm"
                  />
                )}
                <span
                  className={`relative z-10 inline-flex items-center justify-center gap-1.5 ${
                    isActive ? 'text-white' : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {tab === 'king' ? 'King' : 'Queen'}
                  {isDone && !isActive && !privacyHidden && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#C5A059]" />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {/* Section Header */}
        <div className="mt-6 mb-4 flex items-baseline justify-between gap-2">
          <h2 className="text-[16px] sm:text-[17px] font-bold text-[#0F172A]">
            {activeTab === 'king' ? 'Select King Candidate' : 'Select Queen Candidate'}
          </h2>
          <span className="text-[12.5px] font-medium text-[#64748B]">
            Tap 1 candidate
          </span>
        </div>

        {/* Animated Candidate List */}
        <div className="flex-1">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: activeTab === 'queen' ? 20 : -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: activeTab === 'queen' ? -20 : 20 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4"
            >
              {displayedCandidates.map((candidate) => {
                const isSelected =
                  activeTab === 'king'
                    ? selectedKingId === candidate.id
                    : selectedQueenId === candidate.id;

                const showSelectedStyle = isSelected && !privacyHidden;

                return (
                  <button
                    key={candidate.id}
                    type="button"
                    onClick={() => handleSelectCandidate(candidate)}
                    className={`w-full flex items-center justify-between gap-3.5 px-3 sm:px-4 py-3.5 rounded-2xl text-left transition-all active:scale-[0.99] ${
                      showSelectedStyle
                        ? 'bg-white/80 shadow-[0_4px_18px_rgba(15,23,42,0.04)]'
                        : 'bg-transparent hover:bg-white/60'
                    }`}
                  >
                    {/* Left: Avatar + Info */}
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 transition-all ${
                          activeTab === 'king'
                            ? showSelectedStyle
                              ? 'bg-[#0E172A] border-2 border-[#C8A96A] shadow-sm'
                              : 'bg-[#EEF2FA]'
                            : showSelectedStyle
                              ? 'bg-[#C5A059] border-2 border-[#0E172A] shadow-sm'
                              : 'bg-[#FBF1DC]'
                        }`}
                      >
                        {activeTab === 'king' ? (
                          <KingAvatarIcon selected={showSelectedStyle} />
                        ) : (
                          <QueenAvatarIcon selected={showSelectedStyle} />
                        )}
                      </div>

                      <div className="min-w-0">
                        <p
                          className={`text-[12.5px] font-semibold leading-tight ${
                            showSelectedStyle
                              ? activeTab === 'king'
                                ? 'text-[#0F172A]'
                                : 'text-[#6B4E16]'
                              : 'text-[#64748B]'
                          }`}
                        >
                          {candidate.number}
                        </p>
                        <p
                          className={`text-[15.5px] font-bold text-[#0F172A] truncate mt-0.5 transition-all ${
                            privacyHidden ? 'blur-[5px] select-none' : ''
                          }`}
                        >
                          {candidate.name}
                        </p>
                      </div>
                    </div>

                    {/* Right: Check / Radio Circle */}
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-all ${
                        showSelectedStyle
                          ? activeTab === 'king'
                            ? 'bg-[#0E172A] text-[#C8A96A]'
                            : 'bg-[#C5A059] text-[#0E172A]'
                          : 'border-[1.5px] border-[#CBD5E1] bg-transparent'
                      }`}
                    >
                      {showSelectedStyle && (
                        <Check className="w-3.5 h-3.5" strokeWidth={3} />
                      )}
                    </div>
                  </button>
                );
              })}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Scrollable Footer Text (NOT fixed — stays at the bottom of the page) */}
      <footer className="w-full max-w-[420px] md:max-w-2xl mx-auto pt-24 pb-1 flex items-center justify-center gap-1.5 text-[12px] leading-4 text-[#64748B]">
        <Lock className="w-3.5 h-3.5 shrink-0 text-[#64748B]" />
        <span>Encrypted &amp; Anonymous Ballot</span>
      </footer>

      {/* Fixed Continue Button (stays in its exact original position on scroll) */}
      <div className="fixed bottom-12 left-0 right-0 z-30 px-4 sm:px-6 lg:px-8 pointer-events-none">
        <div className="w-full max-w-[420px] md:max-w-2xl mx-auto">
          <button
            type="button"
            disabled={!canContinue}
            onClick={handleContinueClick}
            className={`pointer-events-auto w-full h-[54px] rounded-2xl text-[15.5px] font-semibold tracking-wide transition-all ${
              canContinue
                ? 'bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white shadow-[0_10px_25px_rgba(13,22,41,0.22)] cursor-pointer'
                : 'bg-[#8E95A0] text-white/95 shadow-[0_8px_20px_rgba(15,23,42,0.10)] cursor-not-allowed'
            }`}
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
};