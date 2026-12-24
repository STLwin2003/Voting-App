import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { motion } from "framer-motion";
import { ChevronDown, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { PageTransition } from "../components/voter/PageTransition";
import { CrownEmblem } from "../components/voter/VoterEmblems";
import { fadeUpItem } from "../components/voter/motion";
import {
  getAccessToken,
  getAuthenticatedUser,
  listActiveMajors,
  registerStudent,
} from "../services/auth";
import type { MajorOption } from "../types/auth";

const YEARS = ["I", "II", "III", "IV", "V", "V(Sem-I)", "V(Sem-II)", "VI"] as const;

export function RegistrationPage() {
  const existingUser = getAuthenticatedUser();
  if (getAccessToken() && existingUser) {
    if (existingUser.role === "ADMIN" || existingUser.role === "SUPER_ADMIN") {
      return <Navigate replace to="/admin/dashboard" />;
    }
    return <Navigate replace to="/vote" />;
  }
  return <RegistrationForm />;
}

function RegistrationForm() {
  const navigate = useNavigate();
  const [majors, setMajors] = useState<MajorOption[]>([]);
  const [majorsLoading, setMajorsLoading] = useState(true);
  const [majorsError, setMajorsError] = useState("");

  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [year, setYear] = useState<string>("I");
  const [majorId, setMajorId] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void listActiveMajors()
      .then((availableMajors) => {
        if (!active) return;
        setMajors(availableMajors);
        if (availableMajors[0]) setMajorId(availableMajors[0].id);
      })
      .catch(() => {
        if (active) setMajorsError("Majors could not be loaded. Please retry later.");
      })
      .finally(() => {
        if (active) setMajorsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedMajor = majors.find((m) => m.id === majorId);
  const majorCode = selectedMajor?.code ?? "CEIT";
  const formattedRollNo = rollNumber.trim()
    ? `${year}.${majorCode}-${rollNumber.trim()}`
    : "";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (fullName.trim().length < 2) {
      setError("Please enter your full name.");
      return;
    }
    if (!majorId) {
      setError("Please select your major.");
      return;
    }
    if (!/^[0-9]{1,4}$/.test(rollNumber.trim())) {
      setError("Please enter a valid numeric roll number.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const { user } = await registerStudent({
        email: trimmedEmail,
        name: fullName.trim(),
        majorId,
        rollNumber: formattedRollNo,
        password,
      });

      if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
        navigate("/admin/dashboard", { replace: true });
        return;
      }
      navigate("/vote", { replace: true });
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Registration could not be completed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageTransition>
      <div
        className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
        style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
      >
        <div className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto">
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
              Your details are verified against the official imported student
              roster. Each student may create only one account.
            </p>
          </motion.div>

          <motion.div
            variants={fadeUpItem}
            initial="hidden"
            animate="visible"
            custom={0.12}
            className="w-full bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_30px_rgba(15,23,42,0.04)] p-5 sm:p-7"
          >
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4 sm:space-y-5"
              noValidate
            >
              {(error || majorsError) && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
                >
                  {error || majorsError}
                </div>
              )}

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
                  maxLength={255}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="example@gmail.com"
                  autoComplete="email"
                  className="w-full h-11 sm:h-12 px-4 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
              </div>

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
                  maxLength={255}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  autoComplete="name"
                  className="w-full h-11 sm:h-12 px-4 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="register-roll-number"
                    className="text-[13px] font-semibold text-[#1E293B]"
                  >
                    Roll No.
                  </label>
                  <span className="text-[12px] text-[#64748B] tabular-nums">
                    {formattedRollNo || `e.g. ${year}.${majorCode}-3`}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 sm:gap-3">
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

                  <div className="relative">
                    <select
                      aria-label="Major"
                      name="major_id"
                      value={majorId}
                      disabled={majorsLoading || majors.length === 0}
                      onChange={(e) => setMajorId(e.target.value)}
                      className="w-full h-11 sm:h-12 pl-3 sm:pl-3.5 pr-8 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] font-medium text-[#0F172A] appearance-none focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all cursor-pointer disabled:opacity-60"
                    >
                      {majorsLoading ? (
                        <option value="">Loading…</option>
                      ) : majors.length === 0 ? (
                        <option value="">No majors</option>
                      ) : (
                        majors.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.code}
                          </option>
                        ))
                      )}
                    </select>
                    <ChevronDown className="w-4 h-4 text-[#475569] pointer-events-none absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2" />
                  </div>

                  <input
                    id="register-roll-number"
                    type="text"
                    inputMode="numeric"
                    value={rollNumber}
                    onChange={(e) =>
                      setRollNumber(e.target.value.replace(/[^0-9]/g, ""))
                    }
                    placeholder="No."
                    maxLength={4}
                    className="w-full h-11 sm:h-12 px-3 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-center text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                  />
                </div>
              </div>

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
                    type={showPassword ? "text" : "password"}
                    maxLength={128}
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
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || majorsLoading || majors.length === 0}
                className="w-full h-12 sm:h-[52px] !mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
              >
                {submitting ? "Verifying…" : "Verify & Continue"}
              </button>

              <p className="pt-1 text-center text-[13.5px] text-[#64748B]">
                Already have an account?{" "}
                <Link
                  to="/login"
                  className="font-semibold text-[#0F172A] hover:underline underline-offset-4 transition-colors"
                >
                  Log in
                </Link>
              </p>

              <div className="pt-2 flex items-center justify-center">
                <Link
                  to="/teacher-login"
                  className="px-3.5 py-1.5 rounded-full bg-[#FAF0D7] hover:bg-[#F5E4B8] border border-[#D4B87A]/70 text-[#5C4110] text-[12px] font-semibold transition-colors"
                >
                  Faculty &amp; Teacher Portal
                </Link>
              </div>
            </form>
          </motion.div>
        </div>

        <footer className="pt-8 sm:pt-10 pb-1 flex items-center justify-center gap-1.5 text-[11.5px] sm:text-[12px] text-[#64748B] text-center">
          <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
          <span>One verified ballot per student • Anonymous ballot</span>
        </footer>
      </div>
    </PageTransition>
  );
}
