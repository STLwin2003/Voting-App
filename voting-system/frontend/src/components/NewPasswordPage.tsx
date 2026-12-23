import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { fadeUpItem } from './PageTransition';

interface NewPasswordPageProps {
  onBack: () => void;
  onConfirm: (newPassword: string) => void;
}

const KeyEmblem: React.FC = () => (
  <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#0E172A] border-2 border-[#D4B87A]/70 shadow-sm flex items-center justify-center mx-auto">
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="12"
        r="3.25"
        stroke="#C8A96A"
        strokeWidth="1.9"
      />
      <path
        d="M11.25 12H20"
        stroke="#C8A96A"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M16 12V15"
        stroke="#C8A96A"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <path
        d="M19 12V14.5"
        stroke="#C8A96A"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  </div>
);

export const NewPasswordPage: React.FC<NewPasswordPageProps> = ({
  onBack,
  onConfirm,
}) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please try again.');
      return;
    }

    setError('');
    onConfirm(newPassword);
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
          aria-label="Go back to Enter OTP Code"
          className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all"
        >
          <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
        </button>
      </header>

      {/* Main Centered Container */}
      <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto py-8">
        {/* Emblem + Heading */}
        <motion.div
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.04}
          className="text-center mb-6 sm:mb-8"
        >
          <KeyEmblem />

          <h1
            className="mt-5 text-[28px] sm:text-[32px] font-bold text-[#0F172A] tracking-tight leading-tight"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            New Password
          </h1>

          <p className="mt-2.5 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[300px] sm:max-w-[340px] mx-auto">
            Create a new password for your university voting account.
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

            {/* New Password */}
            <div>
              <label
                htmlFor="new-password"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                New Password
              </label>
              <div className="relative">
                <input
                  id="new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Enter new password"
                  autoComplete="new-password"
                  className="w-full h-11 sm:h-12 pl-4 pr-11 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] transition-colors"
                  aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                >
                  {showNewPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Confirm Password */}
            <div>
              <label
                htmlFor="confirm-new-password"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                Confirm Password
              </label>
              <div className="relative">
                <input
                  id="confirm-new-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Re-enter new password"
                  autoComplete="new-password"
                  className="w-full h-11 sm:h-12 pl-4 pr-11 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] transition-colors"
                  aria-label={
                    showConfirmPassword
                      ? 'Hide confirm password'
                      : 'Show confirm password'
                  }
                >
                  {showConfirmPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Confirm Button */}
            <button
              type="submit"
              className="w-full h-12 sm:h-[52px] !mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all"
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