import React from 'react';
import { motion } from 'framer-motion';
import { ShieldCheck, Vote } from 'lucide-react';
import type { BallotSelection } from '../types/ballot';
import { fadeUpItem } from './PageTransition';

interface VoteConfirmPageProps {
  selection: BallotSelection;
  onConfirmVote: (selection: BallotSelection) => void;
  onEdit: () => void;
}

const KingAvatarBadge: React.FC = () => (
  <div className="w-11 h-11 rounded-full bg-[#0E172A] border-[1.5px] border-[#C8A96A] flex items-center justify-center shrink-0">
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.25" stroke="#C8A96A" strokeWidth="1.75" />
      <path
        d="M5.5 9.5C7.2 7.4 9.5 6.3 12 6.3C14.5 6.3 16.8 7.4 18.5 9.5"
        stroke="#C8A96A"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M8.5 7.2C9.6 8.3 11 8.8 12.6 8.5"
        stroke="#C8A96A"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="9.6" cy="12.4" r="1" fill="#C8A96A" />
      <circle cx="14.4" cy="12.4" r="1" fill="#C8A96A" />
    </svg>
  </div>
);

const QueenAvatarBadge: React.FC = () => (
  <div className="w-11 h-11 rounded-full bg-[#FBF1DC] border-[1.5px] border-[#D4B87A] flex items-center justify-center shrink-0">
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="6.2" stroke="#5C4110" strokeWidth="1.7" />
      <path
        d="M5.8 12.5C5.8 7.5 8.4 5 12 5C15.6 5 18.2 7.5 18.2 12.5C18.2 15.2 19 16.8 19.5 17.5H4.5C5 16.8 5.8 15.2 5.8 12.5Z"
        stroke="#5C4110"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M7.5 9.2C9.5 9.2 10.8 8.2 12 6.8C13.2 8.2 14.5 9.2 16.5 9.2"
        stroke="#5C4110"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="10" cy="12.6" r="0.95" fill="#5C4110" />
      <circle cx="14" cy="12.6" r="0.95" fill="#5C4110" />
    </svg>
  </div>
);

export const VoteConfirmPage: React.FC<VoteConfirmPageProps> = ({
  selection,
  onConfirmVote,
  onEdit,
}) => {
  const { king, queen } = selection;

  return (
    <div
      className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      {/* Centered Card Container */}
      <main className="flex-1 flex items-center justify-center w-full">
        <motion.section
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.05}
          className="w-full max-w-[390px] sm:max-w-[440px] bg-white rounded-[24px] border border-[#E6EAF0] shadow-[0_12px_36px_rgba(15,23,42,0.05)] px-5 sm:px-7 py-7 sm:py-8"
        >
          {/* Top Ballot Box Emblem */}
          <div className="w-14 h-14 sm:w-[60px] sm:h-[60px] rounded-full bg-[#FAF0D7] border border-[#D4B87A] flex items-center justify-center mx-auto">
            <Vote className="w-6 h-6 text-[#5C4110]" strokeWidth={1.9} />
          </div>

          {/* Heading & Warning Copy */}
          <div className="text-center mt-5">
            <h1
              className="text-[25px] sm:text-[28px] font-bold text-[#0F172A] tracking-tight leading-tight"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              Ready to Cast Your Vote?
            </h1>
            <p className="mt-2 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[300px] sm:max-w-[330px] mx-auto">
              Once submitted, your ballot is sealed and{' '}
              <strong className="font-semibold text-[#0F172A]">
                cannot be changed
              </strong>
              .
            </p>
          </div>

          {/* Selection Summary Box */}
          <div className="mt-6 rounded-[18px] bg-[#F8FAFC] border border-[#E6EAF0] p-3 space-y-2.5">
            {/* King Summary Row */}
            <motion.div
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.12}
              className="bg-white rounded-[14px] border border-[#E6EAF0] px-3.5 py-3 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <KingAvatarBadge />
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-[#64748B] leading-tight">
                    King
                  </p>
                  <p className="text-[15px] sm:text-[15.5px] font-bold text-[#0F172A] truncate mt-0.5">
                    {king.name}
                  </p>
                </div>
              </div>

              <span className="px-3.5 py-1.5 rounded-full bg-[#EEF2FA] text-[#0F172A] text-[13px] font-bold tabular-nums shrink-0">
                {king.number}
              </span>
            </motion.div>

            {/* Queen Summary Row */}
            <motion.div
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.18}
              className="bg-white rounded-[14px] border border-[#E6EAF0] px-3.5 py-3 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <QueenAvatarBadge />
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-[#64748B] leading-tight">
                    Queen
                  </p>
                  <p className="text-[15px] sm:text-[15.5px] font-bold text-[#0F172A] truncate mt-0.5">
                    {queen.name}
                  </p>
                </div>
              </div>

              <span className="px-3.5 py-1.5 rounded-full bg-[#FBF1DC] text-[#5C4110] text-[13px] font-bold tabular-nums shrink-0">
                {queen.number}
              </span>
            </motion.div>
          </div>

          {/* Action Buttons */}
          <div className="mt-6 space-y-3">
            <button
              type="button"
              onClick={() => onConfirmVote(selection)}
              className="w-full h-[50px] sm:h-[52px] rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all"
            >
              Confirm &amp; Cast Vote
            </button>

            <button
              type="button"
              onClick={onEdit}
              className="w-full h-[50px] sm:h-[52px] rounded-xl bg-white hover:bg-[#F8FAFC] active:scale-[0.99] border border-[#E2E8F0] text-[#0F172A] text-[15px] font-semibold transition-all"
            >
              Edit
            </button>
          </div>
        </motion.section>
      </main>

      {/* Footer */}
      <footer className="pt-8 pb-1 flex items-center justify-center gap-1.5 text-[12px] text-[#64748B]">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
        <span>Encrypted &amp; Anonymous Ballot</span>
      </footer>
    </div>
  );
};