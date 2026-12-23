import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { fadeUpItem } from './PageTransition';

export interface TeacherLoginData {
  name: string;
  department: string;
}

interface TeacherLoginPageProps {
  onSignIn: (data: TeacherLoginData) => void;
}

const DEPARTMENTS = ['CEIT', 'Civil', 'EC', 'EP', 'Mech', 'Admin & Staff'];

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

export const TeacherLoginPage: React.FC<TeacherLoginPageProps> = ({
  onSignIn,
}) => {
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('CEIT');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();

    if (trimmedName.length < 2) {
      setError('Please enter your name to sign in.');
      return;
    }

    setError('');
    onSignIn({
      name: trimmedName,
      department,
    });
  };

  return (
    <div
      className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
      style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
    >
      {/* Main Centered Container */}
      <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto">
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
            Faculty &amp; Teacher Portal
          </h1>

          <p className="mt-2.5 text-[13px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[310px] sm:max-w-[350px] mx-auto">
            Enter your name and select your department to sign in as a faculty
            client.
          </p>
        </motion.div>

        {/* Sign-In Card */}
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

            {/* Name */}
            <div>
              <label
                htmlFor="teacher-name"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                Name
              </label>
              <input
                id="teacher-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Daw Aye Aye"
                autoComplete="name"
                className="w-full h-11 sm:h-12 px-4 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#475569]/80 focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
              />
            </div>

            {/* Department */}
            <div>
              <label
                htmlFor="teacher-department"
                className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
              >
                Department
              </label>
              <div className="relative">
                <select
                  id="teacher-department"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full h-11 sm:h-12 pl-4 pr-10 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] font-medium text-[#0F172A] appearance-none focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all cursor-pointer"
                >
                  {DEPARTMENTS.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-[#475569] pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            {/* Sign In Button */}
            <button
              type="submit"
              className="w-full h-12 sm:h-[52px] !mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all"
            >
              Sign In
            </button>
          </form>
        </motion.div>
      </main>

      {/* Footer Note */}
      <footer className="pt-8 sm:pt-10 pb-1 flex items-center justify-center gap-2 text-[11.5px] sm:text-[12px] text-[#64748B] text-center max-w-[360px] mx-auto leading-snug">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
        <span>Department-verified faculty access • 2026 University Gala</span>
      </footer>
    </div>
  );
};