import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import {
  CrownCrest,
  IconAdminPanelSettings,
  IconEye,
  IconEyeOff,
  IconLogin,
  IconVerifiedUser,
} from "../components/icons/StitchIcons";
import { getAccessToken, getAuthenticatedUser, loginAdmin } from "../services/auth";
import "./admin-auth-redesign.css";

export function AdminLoginPage() {
  const user = getAuthenticatedUser();
  if (getAccessToken() && (user?.role === "ADMIN" || user?.role === "SUPER_ADMIN")) {
    return <Navigate replace to="/admin/dashboard" />;
  }
  return <AdminLoginForm />;
}

function AdminLoginForm() {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess(false);
    setSubmitting(true);
    try {
      await loginAdmin({ name: name.trim(), password, rememberMe });
      setSuccess(true);
      navigate("/admin/dashboard", { replace: true });
    } catch (requestError: unknown) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Invalid admin name or password",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="adm-login-page">
      <header className="adm-login-header">
        <div className="adm-login-brand">
          <div className="adm-login-brand-seal" aria-hidden="true">
            <CrownCrest width={20} height={20} />
          </div>
          <div className="adm-login-brand-text">
            <span className="adm-login-brand-title">King &amp; Queen</span>
            <span className="adm-login-brand-sub">Admin Console</span>
          </div>
        </div>

        <span role="status" className="adm-login-portal-pill">
          <span className="adm-login-portal-dot" aria-hidden="true" />
          <span>Election Committee Portal</span>
        </span>
      </header>

      <main className="adm-login-main">
        <section className="adm-login-hero" aria-labelledby="admin-login-heading">
          <div className="adm-login-icon-badge" aria-hidden="true">
            <IconAdminPanelSettings width={30} height={30} />
          </div>
          <h1 id="admin-login-heading">Admin Sign In</h1>
          <p>
            Enter your administrator credentials to access the 2026 University Gala
            management console.
          </p>
        </section>

        <article className="adm-login-card">
          <form className="adm-login-form" onSubmit={(e) => void handleSubmit(e)}>
            <label className="adm-login-field">
              <span className="adm-login-label">Admin Name</span>
              <input
                id="admin-name"
                className="adm-login-input"
                type="text"
                autoComplete="username"
                maxLength={255}
                required
                placeholder="e.g. Dr. Aye Thida"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            <div className="adm-login-field">
              <label htmlFor="admin-password" className="adm-login-label">
                Password
              </label>
              <div className="adm-login-pw-wrap">
                <input
                  id="admin-password"
                  className="adm-login-input"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  maxLength={128}
                  required
                  placeholder="Enter admin password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="adm-login-pw-toggle"
                  aria-label="Toggle password visibility"
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <IconEyeOff width={20} height={20} /> : <IconEye width={20} height={20} />}
                </button>
              </div>
            </div>

            <label className="adm-login-remember">
              <input
                className="adm-login-checkbox"
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
              />
              <span>Keep this admin session active on this device</span>
            </label>

            {error && (
              <p className="adm-login-feedback is-error" role="alert">
                {error}
              </p>
            )}

            {success && (
              <p className="adm-login-feedback is-success" role="status">
                Credentials verified. Redirecting to Admin Console…
              </p>
            )}

            <button
              type="submit"
              className="adm-login-submit"
              disabled={submitting}
            >
              <IconLogin width={20} height={20} />
              <span>{submitting ? "Signing In…" : "Sign In to Admin Console"}</span>
            </button>
          </form>
        </article>
      </main>

      <footer className="adm-login-footer">
        <IconVerifiedUser width={16} height={16} />
        <span>2026 University Gala • Role-based encrypted admin access</span>
      </footer>
    </div>
  );
}
