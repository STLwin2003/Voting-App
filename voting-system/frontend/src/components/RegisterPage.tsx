import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { fadeUpItem } from './PageTransition';

export interface RegisterFormData {
  email: string;
  fullName: string;
  year: string;
  major: string;
  rollNumber: string;
  formattedRollNo: string;
  password: string;
  role?: 'student' | 'faculty';
}

interface RegisterPageProps {
  onRegister?: (data: RegisterFormData) => void;
  onGoToLogin?: () => void;
  onGoToTeacherLogin?: () => void;
}

const YEARS = ['I', 'II', 'III', 'IV', 'V(Sem-I)', 'V(Sem-II)', 'VI'];
const MAJORS = ['Civil', 'CEIT', 'EC', 'EP', 'Mech'];

const CrownEmblem: React.FC = () => (
  <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#0E172A] border-2 border-[#D4B87A]/70 shadow-sm flex items-center justify-center mx-auto">
    <svg
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M4.5 16.5L3.5 8.5L8.2 12L12 6.8L15.8 12L20.5 8.5L19.5 16.5H4.5Z"
        stroke="#C8A96A"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M5 19.5H19"
        stroke="#C8A96A"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle cx="12" cy="4.2" r="1.2" fill="#C8A96A" />
      <circle cx="3.5" cy="7.2" r="1" fill="#C8A96A" />
      <circle cx="20.5" cy="7.2" r="1" fill="#C8A96A" />
    </svg>
  </div>
);

export const RegisterPage: React.FC<RegisterPageProps> = ({
  onRegister,
  onGoToLogin,
  onGoToTeacherLogin,
}) => {
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [year, setYear] = useState('I');
  const [major, setMajor] = useState('Civil');
  const [rollNumber, setRollNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (fullName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (!rollNumber.trim()) {
      setError('Please enter your roll number.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setError('');
    const formattedRollNo = `${year}.${major}-${rollNumber.trim()}`;

    onRegister?.({
      email: email.trim(),
      fullName: fullName.trim(),
      year,
      major,
      rollNumber: rollNumber.trim(),
      formattedRollNo,
      password,
    });
  };

  return (
    <div
      className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      {/* Main Centered Container */}
      <div className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto">
        {/* Header */}
        <motion.div
          variants={fadeUpItem}
          initial="hidden"
          animate="visible"
          custom={0.04}
          className="text-center mb-6 sm:mb-8"
        >
          <CrownEmblem />

          <h1
            className="mt-5 text-[26px] sm:text-[32px] font-bold text-[#0F172A] tracking-tight leading-tight"
            style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
          >
            King &amp; Queen Selection
          </h1>

          <p className="mt-2.5 text-[13px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[320px] sm:max-w-[360px] mx-auto">
            Your student ID is used only to verify one vote per student. Your
            choices remain anonymous.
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

            {/* Email */}
            <div>
              <label
                htmlFor="register-email"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                Email
              </label>
              <input
                id="register-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="example@gmail.com"
                autoComplete="email"
                className="w-full h-11 sm:h-12 px-4 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
              />
            </div>

            {/* Full Name */}
            <div>
              <label
                htmlFor="register-fullname"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                Full Name
              </label>
              <input
                id="register-fullname"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter your full name"
                autoComplete="name"
                className="w-full h-11 sm:h-12 px-4 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
              />
            </div>

            {/* Roll No. */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="register-roll-number"
                  className="text-[13px] font-semibold text-[#1E293B]"
                >
                  Roll No.
                </label>
                <span className="text-[12px] text-[#64748B]">e.g. V.CEIT-3</span>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {/* Year */}
                <div className="relative">
                  <select
                    aria-label="Academic Year"
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="w-full h-11 sm:h-12 pl-3 sm:pl-3.5 pr-8 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] font-medium text-[#0F172A] appearance-none focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all cursor-pointer"
                  >
                    {YEARS.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#475569] pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2" />
                </div>

                {/* Major */}
                <div className="relative">
                  <select
                    aria-label="Major"
                    value={major}
                    onChange={(e) => setMajor(e.target.value)}
                    className="w-full h-11 sm:h-12 pl-3 sm:pl-3.5 pr-8 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] font-medium text-[#0F172A] appearance-none focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all cursor-pointer"
                  >
                    {MAJORS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-[#475569] pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2" />
                </div>

                {/* Number */}
                <input
                  id="register-roll-number"
                  type="text"
                  inputMode="numeric"
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="No."
                  maxLength={4}
                  className="w-full h-11 sm:h-12 px-3 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-center text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label
                htmlFor="register-password"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="register-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="new-password"
                  className="w-full h-11 sm:h-12 pl-4 pr-11 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] transition-colors"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              className="w-full h-12 sm:h-[52px] !mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all"
            >
              Verify &amp; Continue
            </button>
            {/* Switch to Login */}
            {onGoToLogin && (
              <p className="pt-1 text-center text-[13.5px] text-[#64748B]">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={onGoToLogin}
                  className="font-semibold text-[#0F172A] hover:underline underline-offset-4 transition-colors"
                >
                  Log in
                </button>
              </p>
            )}
            {/* Temporary Teacher Login Test Button */}
            {onGoToTeacherLogin && (
              <div className="pt-2 flex justify-center">
                <button
                  type="button"
                  onClick={onGoToTeacherLogin}
                  className="px-3.5 py-1.5 rounded-full bg-[#FAF0D7] hover:bg-[#F5E4B8] border border-[#D4B87A]/70 text-[#5C4110] text-[12px] font-semibold transition-colors"
                >
                  Teacher Login (Test)
                </button>
              </div>
            )}

          </form>
        </motion.div>
      </div>

      {/* Footer Note */}
      <footer className="pt-8 sm:pt-10 pb-1 flex items-center justify-center gap-1.5 text-[11.5px] sm:text-[12px] text-[#64748B] text-center">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
        <span>One verified ballot per student • End-to-end encrypted</span>
      </footer>
    </div>
  );
};