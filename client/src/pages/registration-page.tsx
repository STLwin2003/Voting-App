import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { listActiveMajors, registerStudent } from "../services/auth";
import type { MajorOption } from "../types/auth";

export function RegistrationPage() {
  const navigate = useNavigate();
  const [majors, setMajors] = useState<MajorOption[]>([]);
  const [majorsLoading, setMajorsLoading] = useState(true);
  const [majorsError, setMajorsError] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [name, setName] = useState("");
  const [majorId, setMajorId] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    let isCurrent = true;
    void listActiveMajors()
      .then((availableMajors) => {
        if (isCurrent) setMajors(availableMajors);
      })
      .catch(() => {
        if (isCurrent) setMajorsError("Majors could not be loaded. Please retry later.");
      })
      .finally(() => {
        if (isCurrent) setMajorsLoading(false);
      });
    return () => {
      isCurrent = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password.length < 12) {
      setError("Password must be at least 12 characters");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setSubmitting(true);
    try {
      await registerStudent({ name, majorId, rollNumber, password });
      navigate("/login?registered=1", { replace: true });
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Registration could not be completed",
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
      <section className="auth-card" aria-labelledby="register-heading">
        <p className="auth-kicker">JOIN THE CAMPUS COMMUNITY</p>
        <h1 id="register-heading">Create your account</h1>
        <p className="auth-description">
          Register as a student to be part of your university election.
        </p>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label>
            Full name
            <input
              autoComplete="name"
              maxLength={255}
              name="name"
              onChange={(event) => setName(event.target.value)}
              required
              value={name}
            />
          </label>

          <label>
            Major
            <select
              name="major_id"
              onChange={(event) => setMajorId(event.target.value)}
              required
              value={majorId}
            >
              <option value="">
                {majorsLoading ? "Loading majors…" : "Choose your major"}
              </option>
              {majors.map((major) => (
                <option key={major.id} value={major.id}>
                  {major.name} ({major.code})
                </option>
              ))}
            </select>
            {majorsError && <span className="field-note error-text">{majorsError}</span>}
          </label>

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

          <div className="auth-field-grid">
            <label>
              Password
              <input
                autoComplete="new-password"
                maxLength={128}
                minLength={12}
                name="password"
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </label>
            <label>
              Confirm password
              <input
                autoComplete="new-password"
                maxLength={128}
                minLength={12}
                name="confirm_password"
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                type="password"
                value={confirmPassword}
              />
            </label>
          </div>

          {(error || majorsError) && (
            <p className="auth-message error-text" role="alert">
              {error || majorsError}
            </p>
          )}
          <button
            className="auth-submit"
            disabled={submitting || majorsLoading || majors.length === 0}
            type="submit"
          >
            {submitting ? "Creating account…" : "Create student account"}
          </button>
        </form>

        <p className="auth-switch">
          Already registered? <Link to="/login">Sign in</Link>
        </p>
      </section>
    </main>
  );
}
