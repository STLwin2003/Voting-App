import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import {
  IconArrowBack,
  IconKey,
  IconLockReset,
  IconMailCheck,
  IconVerifiedUser,
} from "../components/icons/StitchIcons";
import {
  forgotPassword,
  resetPassword,
  sendVerificationOtp,
  verifyOtp,
} from "../services/auth";

function RecoveryShell({
  title,
  description,
  icon,
  backTo,
  children,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  backTo: string;
  children: ReactNode;
}) {
  return (
    <main className="auth-page">
      <div className="auth-inner">
        <div className="auth-top-row">
          <Link className="auth-back is-icon-only" to={backTo} aria-label="Go back">
            <IconArrowBack width={20} height={20} />
          </Link>
        </div>

        <div className="auth-main-stack">
          <section className="auth-hero">
            <div className="auth-seal" aria-hidden="true">{icon}</div>
            <h1>{title}</h1>
            <p className="auth-description">{description}</p>
          </section>

          <section className="auth-card auth-card-compact">{children}</section>
        </div>

        <footer className="auth-footer-note">
          <IconVerifiedUser width={16} height={16} />
          <span>One verified ballot per student • Anonymous ballot</span>
        </footer>
      </div>
    </main>
  );
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await forgotPassword(email.trim());
      navigate(`/verify-otp?purpose=PASSWORD_RESET&email=${encodeURIComponent(email.trim())}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send verification code");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryShell
      backTo="/login"
      description="Enter your university email address to receive a password reset link."
      icon={<IconLockReset width={28} height={28} />}
      title="Forgot Password"
    >
      <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
        <label>
          Student Email
          <input
            autoComplete="email"
            inputMode="email"
            placeholder="name@university.edu"
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {error && <p className="auth-message error-text" role="alert">{error}</p>}
        <button className="auth-submit" disabled={busy} type="submit">
          {busy ? "Sending…" : "Confirm"}
        </button>
      </form>
    </RecoveryShell>
  );
}

export function VerifyOtpPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const email = searchParams.get("email") ?? "";
  const purpose =
    searchParams.get("purpose") === "EMAIL_VERIFY" ? "EMAIL_VERIFY" : "PASSWORD_RESET";

  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  function updateDigit(index: number, raw: string) {
    const cleaned = raw.replace(/\D/g, "");
    if (cleaned.length > 1) {
      const next = [...digits];
      cleaned
        .slice(0, 6)
        .split("")
        .forEach((ch, idx) => {
          if (idx < 6) next[idx] = ch;
        });
      setDigits(next);
      refs.current[Math.min(5, cleaned.length - 1)]?.focus();
      return;
    }
    const next = [...digits];
    next[index] = cleaned;
    setDigits(next);
    if (cleaned && index < 5) refs.current[index + 1]?.focus();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const code = digits.join("");
    if (code.length !== 6) {
      setError("Enter all 6 digits.");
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
      const result = await verifyOtp({ email, code, purpose });
      if (purpose === "EMAIL_VERIFY") {
        navigate("/login?verified=1", { replace: true });
      } else {
        navigate("/reset-password", {
          replace: true,
          state: { resetToken: result.resetToken ?? "" },
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Code verification failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    if (!email || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const msg =
        purpose === "EMAIL_VERIFY"
          ? await sendVerificationOtp(email)
          : await forgotPassword(email);
      setNotice(msg);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resend code");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryShell
      backTo={purpose === "EMAIL_VERIFY" ? "/login" : "/forgot-password"}
      description={
        purpose === "EMAIL_VERIFY"
          ? "Enter the 6-digit verification code sent to your university email to confirm your account."
          : "We sent a 6-digit verification code to your university email."
      }
      icon={<IconMailCheck width={28} height={28} />}
      title={purpose === "EMAIL_VERIFY" ? "OTP Confirmation" : "Enter OTP Code"}
    >
      <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="auth-field-group">
          <span>{purpose === "EMAIL_VERIFY" ? "6-Digit OTP Code" : "Verification Code"}</span>
          <div className="auth-otp-row" aria-label="Six-digit verification code">
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(el) => {
                  refs.current[index] = el;
                }}
                aria-label={`OTP digit ${index + 1}`}
                inputMode="numeric"
                maxLength={6}
                placeholder="•"
                value={digit}
                onChange={(e) => updateDigit(index, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Backspace" && !digits[index] && index > 0) {
                    refs.current[index - 1]?.focus();
                  }
                }}
              />
            ))}
          </div>
        </div>
        <div className="auth-resend-row">
          <small>Didn&apos;t receive the code?</small>
          <button
            type="button"
            disabled={busy || !email}
            onClick={() => void handleResend()}
            style={{ background: "none", border: 0, color: "#0f172a", fontWeight: 600, cursor: "pointer", padding: 0 }}
          >
            Resend Code
          </button>
        </div>
        {error && <p className="auth-message error-text" role="alert">{error}</p>}
        {notice && <p className="auth-message success-text" role="status">{notice}</p>}
        <button className="auth-submit" disabled={busy} type="submit">
          {busy ? "Verifying…" : "Confirm"}
        </button>
      </form>
    </RecoveryShell>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const resetToken =
    location.state && typeof location.state === "object" && "resetToken" in location.state
      ? String((location.state as { resetToken: unknown }).resetToken ?? "")
      : "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!resetToken) {
      setError("Reset token missing. Restart from Forgot Password.");
      return;
    }
    if (newPassword.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await resetPassword({ resetToken, newPassword });
      navigate("/login?reset=1", { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reset password");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryShell
      backTo="/verify-otp"
      description="Create a new password for your university voting account."
      icon={<IconKey width={28} height={28} />}
      title="New Password"
    >
      <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
        <label>
          New Password
          <input
            autoComplete="new-password"
            minLength={6}
            placeholder="Enter new password"
            required
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </label>
        <label>
          Confirm Password
          <input
            autoComplete="new-password"
            minLength={6}
            placeholder="Re-enter new password"
            required
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
          />
        </label>
        {error && <p className="auth-message error-text" role="alert">{error}</p>}
        <button className="auth-submit" disabled={busy} type="submit">
          {busy ? "Saving…" : "Confirm"}
        </button>
      </form>
    </RecoveryShell>
  );
}
