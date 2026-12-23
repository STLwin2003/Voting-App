import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { CrownCrest, IconVerifiedUser } from "../components/icons/StitchIcons";
import { listActiveMajors, registerStudent } from "../services/auth";
import type { MajorOption } from "../types/auth";

const YEARS = ["I", "II", "III", "IV", "V"] as const;

export function RegistrationPage() {
  const navigate = useNavigate();
  const [majors, setMajors] = useState<MajorOption[]>([]);
  const [majorsLoading, setMajorsLoading] = useState(true);
  const [majorsError, setMajorsError] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [majorId, setMajorId] = useState("");
  const [rollYear, setRollYear] = useState("V");
  const [rollNum, setRollNum] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    let isCurrent = true;
    void listActiveMajors()
      .then((availableMajors) => {
        if (!isCurrent) return;
        setMajors(availableMajors);
        if (availableMajors[0]) setMajorId(availableMajors[0].id);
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

  const selectedMajor = majors.find((m) => m.id === majorId);
  const majorCode = selectedMajor?.code ?? "IT";
  const composedRoll = rollNum.trim() ? `${rollYear}.${majorCode}-${rollNum.trim()}` : "";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!majorId) {
      setError("Please select your major.");
      return;
    }
    if (!/^[0-9]{1,4}$/.test(rollNum.trim())) {
      setError("Enter a numeric student roll number.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await registerStudent({
        email: email.trim(),
        name: name.trim(),
        majorId,
        rollNumber: composedRoll,
        password,
      });
      if (result.verificationEmailSent) {
        navigate(`/verify-otp?purpose=EMAIL_VERIFY&email=${encodeURIComponent(email.trim())}`, {
          replace: true,
        });
        return;
      }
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
      <div className="auth-inner">
        <div className="auth-main-stack">
          <section className="auth-hero" aria-labelledby="register-heading">
            <div className="auth-seal" aria-hidden="true">
              <CrownCrest width={30} height={30} />
            </div>
            <h1 id="register-heading">King &amp; Queen Selection</h1>
            <p className="auth-description">
              Your student ID is used only to verify one vote per student. Your choices remain anonymous.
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
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>

              <label>
                Full Name
                <input
                  autoComplete="name"
                  maxLength={255}
                  name="name"
                  placeholder="Enter your full name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>

              <div className="auth-field-group">
                <div className="auth-label-row">
                  <span>Roll No.</span>
                  <span className="auth-roll-preview">
                    {composedRoll || `e.g. ${rollYear}.${majorCode}-3`}
                  </span>
                </div>
                <div className="auth-roll-grid">
                  <select
                    aria-label="Year number"
                    value={rollYear}
                    onChange={(e) => setRollYear(e.currentTarget.value)}
                  >
                    {YEARS.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>

                  <select
                    aria-label="Major type"
                    name="major_id"
                    value={majorId}
                    required
                    disabled={majorsLoading || majors.length === 0}
                    onChange={(e) => setMajorId(e.currentTarget.value)}
                  >
                    {majorsLoading ? (
                      <option value="">Loading…</option>
                    ) : majors.length === 0 ? (
                      <option value="">No majors</option>
                    ) : (
                      majors.map((major) => (
                        <option key={major.id} value={major.id}>{major.code}</option>
                      ))
                    )}
                  </select>

                  <input
                    aria-label="Student roll number"
                    inputMode="numeric"
                    maxLength={4}
                    pattern="[0-9]*"
                    placeholder="No."
                    required
                    value={rollNum}
                    onChange={(e) => setRollNum(e.currentTarget.value.replace(/\D/g, ""))}
                  />
                </div>
                {majorsError && <span className="field-note error-text">{majorsError}</span>}
              </div>

              <label>
                Password
                <input
                  autoComplete="new-password"
                  maxLength={128}
                  minLength={6}
                  name="password"
                  placeholder="Create a password"
                  required
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>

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
                {submitting ? "Verifying…" : "Verify & Continue"}
              </button>
            </form>
          </section>

          <p className="auth-switch" style={{ margin: 0 }}>
            Already registered? <Link to="/login">Login</Link>
          </p>
        </div>

        <footer className="auth-footer-note">
          <IconVerifiedUser width={16} height={16} />
          <span>One verified ballot per student • Anonymous ballot</span>
        </footer>
      </div>
    </main>
  );
}
