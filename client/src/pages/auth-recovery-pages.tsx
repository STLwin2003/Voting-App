import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { motion } from "framer-motion";
import { ArrowLeft, Eye, EyeOff, MailCheck, ShieldCheck } from "lucide-react";
import { PageTransition } from "../components/voter/PageTransition";
import { KeyEmblem, ResetLockEmblem } from "../components/voter/VoterEmblems";
import { fadeUpItem } from "../components/voter/motion";
import {
  forgotPassword,
  resetPassword,
  verifyOtp,
} from "../services/auth";

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SECONDS = 30;

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Please enter a valid university email address.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      await forgotPassword(trimmed);
      navigate(
        `/verify-otp?purpose=PASSWORD_RESET&email=${encodeURIComponent(trimmed)}`,
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not send verification code.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageTransition>
      <div
        className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-6 sm:py-8"
        style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
      >
        <header className="w-full max-w-[420px] md:max-w-3xl lg:max-w-4xl mx-auto">
          <Link
            to="/login"
            aria-label="Go back to Login"
            className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all"
          >
            <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </Link>
        </header>

        <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto py-8">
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
              Enter your university email address to receive a 6-digit password
              reset code.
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
                  htmlFor="forgot-email"
                  className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
                >
                  Email
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  inputMode="email"
                  maxLength={255}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError("");
                  }}
                  placeholder="example@gmail.com"
                  autoComplete="email"
                  className="w-full h-11 sm:h-12 px-4 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-12 sm:h-[52px] rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
              >
                {busy ? "Sending…" : "Confirm"}
              </button>
            </form>
          </motion.div>
        </main>

        <footer className="pt-8 pb-2 flex items-center justify-center gap-1.5 text-[11.5px] sm:text-[12px] text-[#64748B] text-center">
          <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
          <span>One verified ballot per student • Anonymous ballot</span>
        </footer>
      </div>
    </PageTransition>
  );
}

export function VerifyOtpPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const email = searchParams.get("email") ?? "";

  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  function handleChange(index: number, rawValue: string) {
    const clean = rawValue.replace(/\D/g, "");
    if (!clean) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    const chars = clean.slice(0, OTP_LENGTH - index).split("");
    setDigits((prev) => {
      const next = [...prev];
      chars.forEach((char, offset) => {
        next[index + offset] = char;
      });
      return next;
    });

    if (error) setError("");
    const nextFocusIndex = Math.min(index + chars.length, OTP_LENGTH - 1);
    inputRefs.current[nextFocusIndex]?.focus();
  }

  function handleKeyDown(index: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
      setDigits((prev) => {
        const next = [...prev];
        next[index - 1] = "";
        return next;
      });
    } else if (e.key === "ArrowLeft" && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, OTP_LENGTH);
    if (!pasted) return;

    const next = Array(OTP_LENGTH).fill("");
    pasted.split("").forEach((char, idx) => {
      next[idx] = char;
    });
    setDigits(next);
    if (error) setError("");

    const focusIdx = Math.min(pasted.length, OTP_LENGTH - 1);
    inputRefs.current[focusIdx]?.focus();
  }

  async function handleResend() {
    if (!email || busy || resendCooldown > 0) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const msg = await forgotPassword(email);
      setDigits(Array(OTP_LENGTH).fill(""));
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setNotice(msg);
      inputRefs.current[0]?.focus();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not resend code.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = digits.join("");
    if (code.length < OTP_LENGTH) {
      setError("Please enter all 6 digits of your verification code.");
      const firstEmpty = digits.findIndex((d) => !d);
      inputRefs.current[firstEmpty === -1 ? 0 : firstEmpty]?.focus();
      return;
    }
    if (!email) {
      setError("Email address is missing. Go back and enter your email.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await verifyOtp({ email, code, purpose: "PASSWORD_RESET" });
      navigate("/reset-password", {
        replace: true,
        state: { resetToken: result.resetToken ?? "" },
      });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Code verification failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  const backTo = "/forgot-password";

  return (
    <PageTransition>
      <div
        className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-6 sm:py-8"
        style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
      >
        <header className="w-full max-w-[420px] md:max-w-3xl lg:max-w-4xl mx-auto">
          <Link
            to={backTo}
            aria-label="Go back"
            className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all"
          >
            <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </Link>
        </header>

        <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[430px] mx-auto py-8">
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

            <p className="mt-2.5 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[310px] sm:max-w-[340px] mx-auto">
              We sent a 6-digit verification code to your university email.
            </p>
          </motion.div>

          <motion.div
            variants={fadeUpItem}
            initial="hidden"
            animate="visible"
            custom={0.12}
            className="w-full bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_30px_rgba(15,23,42,0.04)] p-5 sm:p-7"
          >
            <form onSubmit={(e) => void handleSubmit(e)} noValidate>
              <label
                htmlFor="otp-digit-0"
                className="block text-[13px] sm:text-[13.5px] font-semibold text-[#0F172A] mb-3"
              >
                Verification Code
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
                    autoComplete={index === 0 ? "one-time-code" : "off"}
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
                <p role="alert" className="mt-3 text-xs font-medium text-rose-600">
                  {error}
                </p>
              )}

              {notice && !error && (
                <p
                  role="status"
                  className="mt-3 text-xs font-medium text-emerald-700"
                >
                  {notice}
                </p>
              )}

              <div className="mt-5 flex items-center justify-between gap-2 text-[12.5px] sm:text-[13px]">
                <span className="text-[#64748B]">
                  Didn&apos;t receive the code?
                </span>
                <button
                  type="button"
                  disabled={busy || !email || resendCooldown > 0}
                  onClick={() => void handleResend()}
                  className="font-semibold text-[#0F172A] hover:underline underline-offset-4 disabled:text-[#94A3B8] disabled:no-underline disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  {resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : "Resend Code"}
                </button>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-12 sm:h-[52px] mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
              >
                {busy ? "Verifying…" : "Confirm"}
              </button>
            </form>
          </motion.div>
        </main>

        <footer className="pt-8 pb-2 flex items-center justify-center gap-1.5 text-[11.5px] sm:text-[12px] text-[#64748B] text-center">
          <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
          <span>One verified ballot per student • Anonymous ballot</span>
        </footer>
      </div>
    </PageTransition>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const resetToken =
    location.state &&
    typeof location.state === "object" &&
    "resetToken" in location.state
      ? String((location.state as { resetToken: unknown }).resetToken ?? "")
      : "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (!resetToken) {
      setError("Reset session expired. Please restart from Forgot Password.");
      return;
    }
    if (newPassword.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match. Please try again.");
      return;
    }

    setBusy(true);
    try {
      await resetPassword({ resetToken, newPassword });
      navigate("/login?reset=1", { replace: true });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not reset password.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageTransition>
      <div
        className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-6 sm:py-8"
        style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
      >
        <header className="w-full max-w-[420px] md:max-w-3xl lg:max-w-4xl mx-auto">
          <Link
            to="/forgot-password"
            aria-label="Go back"
            className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all"
          >
            <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </Link>
        </header>

        <main className="flex-1 flex flex-col items-center justify-center w-full max-w-[390px] sm:max-w-[440px] mx-auto py-8">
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
                  htmlFor="new-password"
                  className="block text-[13px] font-semibold text-[#1E293B] mb-1.5"
                >
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="new-password"
                    type={showNewPassword ? "text" : "password"}
                    maxLength={128}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder="Enter new password"
                    autoComplete="new-password"
                    className="w-full h-11 sm:h-12 pl-4 pr-11 rounded-xl bg-[#F7F8FA] border border-[#E2E8F0] text-[14.5px] sm:text-[15px] text-[#0F172A] placeholder:text-[#64748B] focus:outline-none focus:bg-white focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] transition-colors"
                    aria-label={
                      showNewPassword ? "Hide new password" : "Show new password"
                    }
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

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
                    type={showConfirmPassword ? "text" : "password"}
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) setError("");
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
                        ? "Hide confirm password"
                        : "Show confirm password"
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

              <button
                type="submit"
                disabled={busy}
                className="w-full h-12 sm:h-[52px] !mt-5 rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
              >
                {busy ? "Saving…" : "Confirm"}
              </button>
            </form>
          </motion.div>
        </main>

        <footer className="pt-8 pb-2 flex items-center justify-center gap-1.5 text-[11.5px] sm:text-[12px] text-[#64748B] text-center">
          <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
          <span>One verified ballot per student • Anonymous ballot</span>
        </footer>
      </div>
    </PageTransition>
  );
}
