import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Award,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  ShieldCheck,
  Timer,
  User,
} from 'lucide-react';
import type { RegisterFormData } from './RegisterPage';
import type { VotingEvent } from '../types/ballot';
import { fadeUpItem } from './PageTransition';

interface VotingHubPageProps {
  voter: RegisterFormData;
  events: VotingEvent[];
  completedEventIds?: string[];
  onSelectVoteNow: (event: VotingEvent) => void;
  onPreviewEvent?: (event: VotingEvent) => void;
  onLogout: () => void;
}

function getRemainingSeconds(closesAt?: string): number {
  if (!closesAt) return 0;
  return Math.max(0, Math.floor((new Date(closesAt).getTime() - Date.now()) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = String(Math.floor(safe / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const seconds = String(safe % 60).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

export const VotingHubPage: React.FC<VotingHubPageProps> = ({
  voter,
  events,
  completedEventIds = [],
  onSelectVoteNow,
  onPreviewEvent,
  onLogout,
}) => {
  const [, setTick] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setTick((t) => t + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <div
      className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-6 sm:py-8"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      <div className="w-full max-w-[420px] md:max-w-3xl lg:max-w-4xl mx-auto flex-1 flex flex-col">
        {/* Top Bar */}
        <header className="relative flex items-center justify-between gap-3 mb-8 sm:mb-10">
          <div className="relative flex items-center gap-3">
            <button
              type="button"
              onClick={() => setProfileOpen((prev) => !prev)}
              aria-label="Voter profile"
              className="h-11 px-3 sm:px-3.5 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center gap-2.5 text-[#0F172A] hover:border-[#CBD5E1] transition-colors"
            >
              <User className="w-[18px] h-[18px] shrink-0" strokeWidth={2} />
              <span className="hidden sm:inline text-[13px] font-semibold text-[#0F172A] max-w-[160px] truncate">
                {voter.fullName}
              </span>
              <span className="hidden md:inline text-[11.5px] font-mono text-[#64748B] bg-[#F1F5F9] px-2 py-0.5 rounded-full">
                {voter.formattedRollNo}
              </span>
            </button>

            {profileOpen && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.18 }}
                className="absolute left-0 top-full mt-2 w-64 rounded-2xl bg-white border border-[#E6EAF0] shadow-lg p-4 z-20"
              >
                <p className="text-xs font-medium text-[#64748B]">
                  {voter.role === 'faculty' ? 'Verified Faculty' : 'Verified Student'}
                </p>
                <p className="text-sm font-semibold text-[#0F172A] mt-0.5 truncate">
                  {voter.fullName}
                </p>
                <p className="text-xs font-mono text-[#475569] mt-0.5">
                  {voter.formattedRollNo}
                </p>
                <p className="text-[11px] text-[#64748B] truncate mt-0.5">
                  {voter.email}
                </p>
                <button
                  type="button"
                  onClick={onLogout}
                  className="mt-3 w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[#F8FAFC] hover:bg-rose-50 text-[#334155] hover:text-rose-700 border border-[#E2E8F0] text-xs font-semibold transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Switch Account
                </button>
              </motion.div>
            )}
          </div>

          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
            <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0" strokeWidth={2.2} />
            <span className="text-[12px] sm:text-[12.5px] font-semibold text-[#0F172A]">
              Privacy Active
            </span>
          </div>
        </header>

        {/* Page Title */}
        <motion.section
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.04}
          className="mb-7 sm:mb-9 md:text-center md:max-w-xl md:mx-auto"
        >
          <h1
            className="text-[28px] sm:text-[34px] lg:text-[38px] font-bold text-[#0F172A] tracking-tight leading-tight"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            Select Your Ballot
          </h1>
          <p className="mt-2.5 text-[13.5px] sm:text-[15px] leading-relaxed text-[#64748B]">
            Cast your vote in each open session. Results remain sealed until the
            gala ceremony.
          </p>
        </motion.section>

        {/* Dynamic Event Cards */}
        <main className="grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-6 items-stretch">
          {events.map((event, index) => {
            const isOpen = event.status === 'open';
            const isClosed = event.status === 'closed';
            const isCompleted = completedEventIds.includes(event.id);
            const secondsLeft = getRemainingSeconds(event.closesAt);

            return (
              <motion.article
                key={event.id}
                variants={fadeUpItem}
                initial="hidden"
                animate="visible"
                custom={0.1 + index * 0.08}
                className="bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_28px_rgba(15,23,42,0.04)] hover:shadow-[0_12px_32px_rgba(15,23,42,0.07)] transition-shadow p-6 sm:p-7 flex flex-col"
              >
                <div className="flex items-center justify-between mb-3.5">
                  {isCompleted ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] text-[12px] font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2.4} />
                      Voted
                    </span>
                  ) : isOpen ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] text-[12px] font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                      Open Now
                    </span>
                  ) : isClosed ? (
                    <span className="inline-flex items-center px-3 py-1 rounded-full bg-rose-50 text-rose-700 text-[12px] font-semibold">
                      Closed
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EEF2F6] text-[#64748B] text-[12px] font-semibold">
                      Upcoming
                    </span>
                  )}

                  {isOpen ? (
                    <Award className="w-5 h-5 text-[#C5A059]" strokeWidth={1.9} />
                  ) : (
                    <Clock className="w-5 h-5 text-[#64748B]" strokeWidth={1.8} />
                  )}
                </div>

                <h2 className="text-[19px] sm:text-[21px] font-bold text-[#0F172A] tracking-tight">
                  {event.title}
                </h2>
                <p className="mt-2 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B]">
                  {event.description}
                </p>

                {isOpen && event.closesAt && (
                  <div className="mt-5 px-4 py-3 rounded-xl bg-[#FDF4DC] border border-[#E6CA8A] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[#6B4E16]">
                      <Timer className="w-4 h-4 shrink-0" strokeWidth={2} />
                      <span className="text-[12.5px] sm:text-[13px] font-medium">
                        Voting closes in
                      </span>
                    </div>
                    <span className="text-[14.5px] sm:text-[15px] font-bold text-[#4A340B] tabular-nums tracking-tight">
                      {formatCountdown(secondsLeft)}
                    </span>
                  </div>
                )}

                <div className="mt-5 md:mt-auto pt-4">
                  {isCompleted ? (
                    <button
                      type="button"
                      disabled
                      className="w-full h-[50px] rounded-xl bg-[#E2E8F0] text-[#64748B] border border-[#CBD5E1]/70 text-[15px] font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                      Completed
                    </button>
                  ) : isOpen ? (
                    <button
                      type="button"
                      onClick={() => onSelectVoteNow(event)}
                      className="w-full h-[50px] rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold transition-all shadow-sm"
                    >
                      {event.actionLabel || 'Vote Now'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isClosed}
                      onClick={() => onPreviewEvent?.(event)}
                      className="w-full h-[50px] rounded-xl bg-white hover:bg-[#F8FAFC] disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99] border border-[#E2E8F0] text-[#0F172A] text-[15px] font-semibold transition-all"
                    >
                      {event.actionLabel || (isClosed ? 'Session Ended' : 'Preview')}
                    </button>
                  )}
                </div>
              </motion.article>
            );
          })}
        </main>
      </div>

      {/* Footer */}
      <footer className="pt-10 pb-2 flex items-center justify-center gap-1.5 text-[12px] text-[#64748B]">
        <Lock className="w-3.5 h-3.5 shrink-0 text-[#64748B]" />
        <span>Encrypted &amp; Anonymous Ballot</span>
      </footer>
    </div>
  );
};