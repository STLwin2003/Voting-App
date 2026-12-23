import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react';
import { fadeUpItem } from './PageTransition';

interface ForgotPasswordPageProps {
  onBack: () => void;
  onConfirm?: (email: string) => void;
}

const ResetLockEmblem: React.FC = () => (
  <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#0E172A] border-2 border-[#D4B87A]/70 shadow-sm flex items-center justify-center mx-auto">
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Circular reset arrow */}
      <path
        d="M4.5 13A7.5 7.5 0 1 0 6.6 6.8L4.5 8.8"
        stroke="#C8A96A"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4.5 5.2V8.8H8.1"
        stroke="#C8A96A"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Center padlock */}
      <rect
        x="9.25"
        y="11.75"
        width="5.5"
        height="4.4"
        rx="1.1"
        fill="#C8A96A"
      />
      <path
        d="M10.4 11.75V10.45A1.6 1.6 0 0 1 13.6 10.45V11.75"
        stroke="#C8A96A"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  </div>
);

export const ForgotPasswordPage: React.FC<ForgotPasswordPageProps> = ({
  onBack,
  onConfirm,
}) => {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sentToEmail, setSentToEmail] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();

    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError('Please enter a valid university email address.');
      return;
    }

    setError('');
    setSentToEmail(trimmed);
    onConfirm?.(trimmed);
  };

  return (
    <div
      className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-6 sm:py-8"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      {/* Top Bar with Back Button */}
      <header className="w-full max-w-[420px] md:max-w-3xl lg:max-w-4xl mx-auto">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back to Login"
          className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all"
        >
          <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
        </button>
      </header>

      {/* Main Centered Container */}
      <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto py-8">
        {/* Header */}
        <motion.div
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.04}
          className="text-center mb-6 sm:mb-8"
        >
          <ResetLockEmblem />

          <h1
            className="mt-5 text-[28px] sm:text-[32px] font-bold text-[#0F172A] tracking-tight leading-tight"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            Forgot Password
          </h1>

          <p className="mt-2.5 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[310px] sm:max-w-[345px] mx-auto">
            Enter your university email address to receive a password reset link.
          </p>
        </motion.div>

        {/* Form Card */}
        <motion.div
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.12}
          className="w-full bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_30px_rgba(15,23,42,0.04)] p-5 sm:p-7"
        >
          <form onSubmit={handleSubmit} className="space-y-4 sm:space-y-5" noValidate>
            {error && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {error}
              </div>
            )}

            {sentToEmail && !error && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>
                  A password reset link has been sent to{' '}
                  <strong className="break-all">{sentToEmail}</strong>.
                </span>
              </div>
            )}

            {/* Email */}
            <div>
              <label
                htmlFor="forgot-email"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                Email
              </label>
              <input
                id="forgot-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError('');
                }}
                placeholder="example@gmail.com"
                autoComplete="email"
                className="w-full h-11 sm:h-12 px-4 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
              />
            </div>

            {/* Confirm Button */}
            <button
              type="submit"
              className="w-full h-12 sm:h-[52px] rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all"
            >
              Confirm
            </button>
          </form>
        </motion.div>
      </main>

      {/* Footer Note */}
      <footer className="pt-8 pb-2 flex items-center justify-center gap-1.5 text-[11.5px] sm:text-[12px] text-[#64748B] text-center">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
        <span>One verified ballot per student • End-to-end encrypted</span>
      </footer>
    </div>
  );
};