import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { PageTransition } from "../components/voter/PageTransition";
import { CrownEmblem } from "../components/voter/VoterEmblems";
import { fadeUpItem } from "../components/voter/motion";
import {
  getAccessToken,
  getAuthenticatedUser,
  loginStudent,
} from "../services/auth";

export function LoginPage() {
  const existingUser = getAuthenticatedUser();
  if (getAccessToken() && existingUser) {
    if (existingUser.role === "ADMIN" || existingUser.role === "SUPER_ADMIN") {
      return <Navigate replace to="/admin/dashboard" />;
    }
    return <Navigate replace to="/vote" />;
  }
  return <LoginForm />;
}

function LoginForm() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [toastMessage, setToastMessage] = useState<string | null>(() => {
    if (searchParams.get("verified") === "1") {
      return "Email verified. Sign in to continue.";
    }
    if (searchParams.get("reset") === "1") {
      return "Password updated successfully. Please sign in.";
    }
    if (searchParams.get("registered") === "1") {
      return "Account created successfully. Please sign in.";
    }
    return null;
  });

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setToastMessage(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      const user = await loginStudent({ email: trimmedEmail, password });
      if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
        navigate("/admin/dashboard", { replace: true });
        return;
      }
      navigate("/vote", { replace: true });
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Sign in could not be completed.",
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
        <AnimatePresence>
          {toastMessage && (
            <motion.div
              role="status"
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              className="fixed top-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-[390px] px-4 py-3 rounded-2xl bg-[#0D1629] text-white border border-[#C8A96A]/40 shadow-lg flex items-center gap-2.5 text-[13px] font-medium"
            >
              <CheckCircle2 className="w-4 h-4 text-[#C8A96A] shrink-0" />
              <span>{toastMessage}</span>
            </motion.div>
          )}
        </AnimatePresence>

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

            <p className="mt-2.5 text-[13px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[310px] sm:max-w-[350px] mx-auto">
              Sign in with your university email and password to cast your
              anonymous vote.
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
              {error && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div>
                <label
                  htmlFor="login-email"
                  className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
                >
                  Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  inputMode="email"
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
                  htmlFor="login-password"
                  className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    autoComplete="current-password"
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

                <div className="mt-2.5 flex justify-end">
                  <Link
                    to="/forgot-password"
                    className="text-[12.5px] font-medium text-[#64748B] hover:text-[#0F172A] underline underline-offset-4 transition-colors"
                  >
                    Forgot Password?
                  </Link>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 sm:h-[52px] !mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
              >
                {submitting ? "Signing in…" : "Login"}
              </button>

              <p className="pt-1 text-center text-[13.5px] text-[#64748B]">
                Don&apos;t have an account?{" "}
                <Link
                  to="/register"
                  className="font-semibold text-[#0F172A] hover:underline underline-offset-4 transition-colors"
                >
                  Register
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
          <span>One verified ballot per voter • Anonymous ballot</span>
        </footer>
      </div>
    </PageTransition>
  );
}
