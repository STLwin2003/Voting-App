import { useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { loginStudent } from "../services/auth";

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [rollNumber, setRollNumber] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState(
    searchParams.get("registered") === "1"
      ? "Account created. Sign in to continue."
      : "",
  );
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      const user = await loginStudent({ rollNumber, password });
      if (user.role === "ADMIN" || user.role === "SUPER_ADMIN") {
        navigate("/admin/majors");
        return;
      }
      setMessage("Signed in successfully. Your session is ready.");
      setPassword("");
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
      <Link className="auth-back" to="/" aria-label="Back to Campus Crown home">
        <span aria-hidden="true">←</span> Campus Crown
      </Link>
      <section className="auth-card auth-card-compact" aria-labelledby="login-heading">
        <p className="auth-kicker">WELCOME BACK</p>
        <h1 id="login-heading">Sign in</h1>
        <p className="auth-description">
          Use your student roll number and password to continue.
        </p>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label>
            Roll number
            <input
              autoComplete="username"
              maxLength={100}
              name="roll_number"
              onChange={(event) => setRollNumber(event.target.value)}
              required
              value={rollNumber}
            />
          </label>
          <label>
            Password
            <input
              autoComplete="current-password"
              maxLength={128}
              name="password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>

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
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="auth-switch">
          New to Campus Crown? <Link to="/register">Create a student account</Link>
        </p>
      </section>
    </main>
  );
}
