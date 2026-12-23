import React, { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, MailCheck, ShieldCheck } from 'lucide-react';
import type { VotingEvent } from '../types/ballot';
import { fadeUpItem } from './PageTransition';

interface OtpConfirmationPageProps {
  event: VotingEvent;
  onBack: () => void;
  onConfirm: (otpCode: string, event: VotingEvent) => void;
}

const OTP_LENGTH = 6;

export const OtpConfirmationPage: React.FC<OtpConfirmationPageProps> = ({
  event,
  onBack,
  onConfirm,
}) => {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [error, setError] = useState('');
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const handleChange = (index: number, rawValue: string) => {
    const clean = rawValue.replace(/\D/g, '');
    if (!clean) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    // Handle multi-digit input or autofill
    const chars = clean.slice(0, OTP_LENGTH - index).split('');
    setDigits((prev) => {
      const next = [...prev];
      chars.forEach((char, offset) => {
        next[index + offset] = char;
      });
      return next;
    });

    if (error) setError('');

    const nextFocusIndex = Math.min(index + chars.length, OTP_LENGTH - 1);
    inputRefs.current[nextFocusIndex]?.focus();
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
      setDigits((prev) => {
        const next = [...prev];
        next[index - 1] = '';
        return next;
      });
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH);
    if (!pasted) return;

    const next = Array(OTP_LENGTH).fill('');
    pasted.split('').forEach((char, idx) => {
      next[idx] = char;
    });
    setDigits(next);
    if (error) setError('');

    const focusIdx = Math.min(pasted.length, OTP_LENGTH - 1);
    inputRefs.current[focusIdx]?.focus();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length < OTP_LENGTH) {
      setError('Please enter all 6 digits of your verification code.');
      const firstEmpty = digits.findIndex((d) => !d);
      inputRefs.current[firstEmpty === -1 ? 0 : firstEmpty]?.focus();
      return;
    }

    setError('');
    onConfirm(code, event);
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
          aria-label="Go back to Voting Hub"
          className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all"
        >
          <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
        </button>
      </header>

      {/* Main Centered Section */}
      <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[430px] mx-auto py-8">
        {/* Emblem + Title */}
        <motion.div
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.04}
          className="text-center mb-7 sm:mb-8"
        >
          <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#0E172A] border-2 border-[#D4B87A]/70 shadow-sm flex items-center justify-center mx-auto">
            <MailCheck className="w-7 h-7 text-[#C8A96A]" strokeWidth={1.85} />
          </div>

          <h1
            className="mt-5 text-[28px] sm:text-[32px] font-bold text-[#0F172A] tracking-tight leading-tight"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            OTP Confirmation
          </h1>

          <p className="mt-2.5 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[310px] sm:max-w-[340px] mx-auto">
            Enter the 6-digit verification code sent to your university email to
            confirm your account.
          </p>
        </motion.div>

        {/* OTP Card */}
        <motion.div
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.12}
          className="w-full bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_30px_rgba(15,23,42,0.04)] p-5 sm:p-7"
        >
          <form onSubmit={handleSubmit} noValidate>
            <label
              htmlFor="otp-digit-0"
              className="block text-[13px] sm:text-[13.5px] font-semibold text-[#0F172A] mb-3"
            >
              6-Digit OTP Code
            </label>

            <div className="grid grid-cols-6 gap-2 sm:gap-2.5">
              {digits.map((digit, index) => (
                <input
                  key={index}
                  id={`otp-digit-${index}`}
                  ref={(el) => {
                    inputRefs.current[index] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  maxLength={1}
                  value={digit}
                  placeholder="•"
                  aria-label={`OTP digit ${index + 1}`}
                  onChange={(e) => handleChange(index, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(index, e)}
                  onPaste={handlePaste}
                  onFocus={(e) => e.target.select()}
                  className="w-full h-12 sm:h-[54px] rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-center text-[18px] sm:text-[20px] font-semibold text-[#0F172A] placeholder:text-[#475569] placeholder:text-[22px] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
              ))}
            </div>

            {error && (
              <p className="mt-3 text-xs font-medium text-rose-600">{error}</p>
            )}

            <button
              type="submit"
              className="w-full h-12 sm:h-[52px] mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all"
            >
              Confirm
            </button>
          </form>
        </motion.div>
      </main>

      {/* Footer */}
      <footer className="pt-8 pb-2 flex items-center justify-center gap-1.5 text-[11.5px] sm:text-[12px] text-[#64748B] text-center">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
        <span>One verified ballot per student • End-to-end encrypted</span>
      </footer>
    </div>
  );
};