import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, MailCheck, ShieldCheck } from 'lucide-react';
import { fadeUpItem } from './PageTransition';

interface ResetOtpPageProps {
  email: string;
  onBack: () => void;
  onConfirm: (otpCode: string) => void;
  onResendCode?: (email: string) => void;
}

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 30;

export const ResetOtpPage: React.FC<ResetOtpPageProps> = ({
  email,
  onBack,
  onConfirm,
  onResendCode,
}) => {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [error, setError] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendNotice, setResendNotice] = useState(false);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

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

  const handleKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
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
    const pasted = e.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, OTP_LENGTH);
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

  const handleResend = () => {
    if (resendCooldown > 0) return;
    setDigits(Array(OTP_LENGTH).fill(''));
    setError('');
    setResendCooldown(RESEND_COOLDOWN_SECONDS);
    setResendNotice(true);
    onResendCode?.(email);
    inputRefs.current[0]?.focus();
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
    onConfirm(code);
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
          aria-label="Go back to Forgot Password"
          className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all"
        >
          <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
        </button>
      </header>

      {/* Main Centered Container */}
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
            Enter OTP Code
          </h1>

          <p className="mt-2.5 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[300px] sm:max-w-[335px] mx-auto">
            We sent a 6-digit verification code to your university email.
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
              htmlFor="reset-otp-0"
              className="block text-[13px] sm:text-[13.5px] font-semibold text-[#0F172A] mb-3"
            >
              Verification Code
            </label>

            <div className="grid grid-cols-6 gap-2 sm:gap-2.5">
              {digits.map((digit, index) => (
                <input
                  key={index}
                  id={`reset-otp-${index}`}
                  ref={(el) => {
                    inputRefs.current[index] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  maxLength={1}
                  value={digit}
                  placeholder="•"
                  aria-label={`Verification code digit ${index + 1}`}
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

            {resendNotice && !error && (
              <p className="mt-3 text-xs font-medium text-emerald-700">
                A new 6-digit code was sent to{' '}
                <span className="font-semibold break-all">{email}</span>.
              </p>
            )}

            {/* Resend Row */}
            <div className="mt-5 flex items-center justify-between gap-2 text-[12.5px] sm:text-[13px]">
              <span className="text-[#64748B]">Didn&apos;t receive the code?</span>
              <button
                type="button"
                disabled={resendCooldown > 0}
                onClick={handleResend}
                className="font-semibold text-[#0F172A] hover:underline underline-offset-4 disabled:text-[#94A3B8] disabled:no-underline disabled:cursor-not-allowed transition-colors"
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend Code'}
              </button>
            </div>

            {/* Confirm Button */}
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