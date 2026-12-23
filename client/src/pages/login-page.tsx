import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { CrownCrest, IconVerifiedUser } from "../components/icons/StitchIcons";
import { loginStudent } from "../services/auth";

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState(() => {
    if (searchParams.get("verified") === "1") return "Email verified. Sign in to continue.";
    if (searchParams.get("reset") === "1") return "Password updated. Sign in with your new password.";
    if (searchParams.get("registered") === "1") return "Account created. Sign in to continue.";
    return "";
  });
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      const user = await loginStudent({ email, password });
      if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
        navigate("/admin/dashboard");
        return;
      }
      navigate("/vote");
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Sign in could not be completed",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-inner">
        <div className="auth-main-stack">
          <section className="auth-hero" aria-labelledby="login-heading">
            <div className="auth-seal" aria-hidden="true">
              <CrownCrest width={30} height={30} />
            </div>
            <h1 id="login-heading">King &amp; Queen Selection</h1>
            <p className="auth-description">
              Sign in with your email and password to cast your anonymous vote.
            </p>
          </section>

          <section className="auth-card auth-card-compact">
            <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
              <label>
                Email
                <input
                  autoComplete="email"
                  inputMode="email"
                  maxLength={255}
                  name="email"
                  placeholder="Enter your email"
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  type="email"
                  value={email}
                />
              </label>

              <label>
                Password
                <input
                  autoComplete="current-password"
                  maxLength={128}
                  name="password"
                  placeholder="Enter your password"
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
              </label>

              <div className="auth-forgot-row">
                <Link to="/forgot-password">Forgot Password?</Link>
              </div>

              {error && (
                <p className="auth-message error-text" role="alert">
                  {error}
                </p>
              )}
              {message && (
                <p className="auth-message success-text" role="status">
                  {message}
                </p>
              )}

              <button className="auth-submit" disabled={submitting} type="submit">
                {submitting ? "Signing in…" : "Login"}
              </button>
            </form>
          </section>

          <p className="auth-switch" style={{ margin: 0 }}>
            New student? <Link to="/register">Verify &amp; Register</Link>
          </p>
          <p className="auth-switch" style={{ margin: "-12px 0 0", fontSize: 12 }}>
            Administrator? <Link to="/admin/login">Admin Sign In</Link>
          </p>
        </div>

        <footer className="auth-footer-note">
          <IconVerifiedUser width={16} height={16} />
          <span>One verified ballot per voter • Anonymous ballot</span>
        </footer>
      </div>
    </main>
  );
}
