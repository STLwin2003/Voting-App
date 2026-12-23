import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  ErrorState,
  LoadingState,
} from "../components/admin/AdminControls";
import {
  IconCheck,
  IconPdf,
  IconTable,
  IconWarning,
} from "../components/icons/StitchIcons";
import { downloadAnalyticsCsv, downloadAnalyticsPdf } from "../services/analytics";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  getSystemSettings,
  updateSystemSettings,
  type SystemSettings,
} from "../services/system-settings";

type SettingsTab = "general" | "privacy" | "danger";

export function AdminSettingsPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "SUPER_ADMIN") return <Navigate replace to="/admin/dashboard" />;
  return <AdminSettingsContent />;
}

function AdminSettingsContent() {
  const [tab, setTab] = useState<SettingsTab>("privacy");
  const [settings, setSettings] = useState<SystemSettings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmLock, setConfirmLock] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    void getSystemSettings()
      .then((data) => {
        if (active) {
          setSettings(data);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load settings");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function applySetting(
    patch: {
      enforceOneVotePerEmail?: boolean;
      votingSystemLocked?: boolean;
      hideLiveVoteCounts?: boolean;
      privacyBlurDefault?: boolean;
    },
    message: string,
  ) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const updated = await updateSystemSettings(patch);
      setSettings(updated);
      setNotice(message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update settings");
    } finally {
      setSaving(false);
      setConfirmLock(null);
    }
  }

  async function handleExport(kind: "pdf" | "csv") {
    if (exporting) return;
    setExporting(kind);
    setError("");
    setNotice("");
    try {
      const filename =
        kind === "pdf"
          ? await downloadAnalyticsPdf({})
          : await downloadAnalyticsCsv({}, "results");
      setNotice(`Generated ${filename}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Export failed");
    } finally {
      setExporting("");
    }
  }

  return (
    <AdminLayout title="System Settings">
      <div className="cc-page-heading">
        <div>
          <h1>System Settings &amp; Security Controls</h1>
          <p>Configure ballot privacy rules, export verified results, or manage protected system actions.</p>
        </div>
      </div>

      {/* Exact Stitch Segmented Tabs */}
      <div role="tablist" aria-label="Settings sections" className="st-segmented">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "general"}
          onClick={() => setTab("general")}
        >
          General
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "privacy"}
          onClick={() => setTab("privacy")}
        >
          Privacy &amp; Security
        </button>
        <button
          type="button"
          role="tab"
          className="is-danger"
          aria-selected={tab === "danger"}
          onClick={() => setTab("danger")}
        >
          Danger Zone
        </button>
      </div>

      {error && <ErrorState>{error}</ErrorState>}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {loading ? (
        <LoadingState>Loading system settings…</LoadingState>
      ) : (
        <div className="st-split">
          {/* Left Main Settings Card */}
          <section className="cc-content-card" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ paddingBottom: 14, borderBottom: "1px solid #e2e8f0" }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
                {tab === "general" ? "General Election Settings" : tab === "danger" ? "Protected System Controls" : "Privacy & Security"}
              </h2>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "#5f6e84" }}>
                {tab === "general"
                  ? "Single-flow WHOLE vs BY_MAJOR mode locking and role permissions."
                  : tab === "danger"
                    ? "High-impact actions require explicit Super Admin confirmation."
                    : "Protect voter anonymity and prevent shoulder-surfing during live gala voting."}
              </p>
            </div>

            {tab === "general" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, fontSize: 13, color: "#5f6e84", lineHeight: 1.6 }}>
                <div className="st-control-card">
                  <div>
                    <strong>Active Election Mode Mutual Exclusion</strong>
                    <small>Enforced atomically in MongoDB via <code>ElectionControl</code>. Manage sessions from <Link style={{ textDecoration: "underline", color: "#0f172a" }} to="/admin/unified">Voting Events</Link>.</small>
                  </div>
                  <span className="cc-badge is-active"><span aria-hidden="true" />Enforced</span>
                </div>
                <div className="st-control-card">
                  <div>
                    <strong>Role Model Mapping</strong>
                    <small>Accounts use <strong>STUDENT</strong>, <strong>STAFF</strong>, <strong>ADMIN</strong> (<strong>READ</strong> or <strong>READ_WRITE</strong> permission), or <strong>SUPER_ADMIN</strong> roles in MongoDB. Staff vote in <strong>WHOLE</strong> mode only. Read/Write Admins and Super Admins can manage Staff; only <strong>SUPER_ADMIN</strong> can manage Admin/Super Admin accounts, change global settings, or resolve tied scopes.</small>
                  </div>
                  <span className="cc-code">4 Roles</span>
                </div>
              </div>
            )}

            {tab === "privacy" && settings && (
              <div className="st-control-list">
                <div className="st-control-card">
                  <div>
                    <strong>Enforce One Vote Per Gmail</strong>
                    <small>
                      Lock each voter email to a single ballot submission per session via MongoDB unique index.
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className="st-switch"
                    aria-checked={settings.enforceOneVotePerEmail}
                    aria-label="Toggle enforce one vote per Gmail"
                    disabled={saving}
                    onClick={() =>
                      void applySetting(
                        { enforceOneVotePerEmail: !settings.enforceOneVotePerEmail },
                        settings.enforceOneVotePerEmail
                          ? "One-vote-per-email enforcement disabled."
                          : "One-vote-per-email enforcement enabled.",
                      )
                    }
                  >
                    <span className="st-switch-thumb">
                      {settings.enforceOneVotePerEmail && <IconCheck width={11} height={11} />}
                    </span>
                  </button>
                </div>

                <div className="st-control-card">
                  <div>
                    <strong>Enable Voter Anti-Shoulder-Surfing Privacy Mode by Default</strong>
                    <small>Mask vote totals on the Live Leaderboard until an administrator clicks Reveal.</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className="st-switch"
                    aria-checked={settings.privacyBlurDefault}
                    aria-label="Toggle anti-shoulder-surfing privacy mode default"
                    disabled={saving}
                    onClick={() =>
                      void applySetting(
                        { privacyBlurDefault: !settings.privacyBlurDefault },
                        settings.privacyBlurDefault
                          ? "Privacy blur default disabled."
                          : "Privacy blur default enabled.",
                      )
                    }
                  >
                    <span className="st-switch-thumb">
                      {settings.privacyBlurDefault && <IconCheck width={11} height={11} />}
                    </span>
                  </button>
                </div>

                <div className="st-control-card">
                  <div>
                    <strong>Hide Live Vote Counts from Public &amp; Admins</strong>
                    <small>Keep standings sealed while a session is RUNNING or PAUSED (Super Admin bypasses for audit).</small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    className="st-switch"
                    aria-checked={settings.hideLiveVoteCounts}
                    aria-label="Toggle hide live vote counts"
                    disabled={saving}
                    onClick={() =>
                      void applySetting(
                        { hideLiveVoteCounts: !settings.hideLiveVoteCounts },
                        settings.hideLiveVoteCounts
                          ? "Live vote counts are now visible."
                          : "Live vote counts are now hidden.",
                      )
                    }
                  >
                    <span className="st-switch-thumb">
                      {settings.hideLiveVoteCounts && <IconCheck width={11} height={11} />}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {tab === "danger" && settings && (
              <p style={{ margin: 0, fontSize: 13, color: "#5f6e84", lineHeight: 1.6 }}>
                Use the red-bordered <strong>Danger Zone</strong> card on the right to Archive &amp; Reset voting sessions or lock the entire voting system server-side (HTTP 423).
              </p>
            )}
          </section>

          {/* Right Column: Export Data + Danger Zone */}
          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            <section className="cc-content-card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Export Data</h2>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#5f6e84" }}>
                  Download server-authoritative election tallies without exposing voter identities.
                </p>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <button
                  type="button"
                  className="cc-primary"
                  style={{ width: "100%" }}
                  disabled={exporting !== ""}
                  onClick={() => void handleExport("pdf")}
                >
                  <IconPdf width={18} height={18} />
                  <span>{exporting === "pdf" ? "Generating PDF…" : "Download Final Results (PDF)"}</span>
                </button>
                <button
                  type="button"
                  className="cc-secondary"
                  style={{ width: "100%" }}
                  disabled={exporting !== ""}
                  onClick={() => void handleExport("csv")}
                >
                  <IconTable width={18} height={18} />
                  <span>{exporting === "csv" ? "Exporting CSV…" : "Download Ballot Summary (CSV)"}</span>
                </button>
              </div>
            </section>

            {/* Red-bordered Danger Zone Card */}
            <section
              className="cc-content-card"
              style={{ borderColor: "#ba1a1a", display: "flex", flexDirection: "column", gap: 14 }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#ba1a1a" }}>
                <IconWarning width={20} height={20} />
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Danger Zone</h2>
              </div>

              <div style={{ padding: 14, borderRadius: 12, background: "#ffdad6", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <strong style={{ display: "block", fontSize: 13, color: "#410002" }}>
                    Reset All Votes for Current Event
                  </strong>
                  <small style={{ fontSize: 12, color: "#410002" }}>
                    Archive &amp; Reset preserves ballot history (Decision 6)
                  </small>
                </div>
                <Link
                  to="/admin/unified"
                  style={{
                    flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center",
                    minHeight: 44, padding: "0 14px", borderRadius: 10, background: "#ba1a1a", color: "#fff", fontSize: 12, fontWeight: 600,
                  }}
                >
                  Reset Votes
                </Link>
              </div>

              {settings && (
                <div style={{ padding: 14, borderRadius: 12, background: "#ffdad6", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <div>
                    <strong style={{ display: "block", fontSize: 13, color: "#410002" }}>
                      Lock Entire Voting System
                    </strong>
                    <small style={{ fontSize: 12, color: "#410002" }}>
                      {settings.votingSystemLocked ? "Currently LOCKED (HTTP 423)" : "Requires confirmation"}
                    </small>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setConfirmLock(!settings.votingSystemLocked)}
                    style={{
                      flex: "none", minHeight: 44, padding: "0 14px", borderRadius: 10, border: 0, cursor: "pointer",
                      background: settings.votingSystemLocked ? "#005236" : "#ba1a1a",
                      color: "#fff", fontSize: 12, fontWeight: 600,
                    }}
                  >
                    {settings.votingSystemLocked ? "Unlock System" : "Lock System"}
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {confirmLock !== null && (
        <ConfirmDialog
          title={confirmLock ? "Lock voting system" : "Unlock voting system"}
          onCancel={() => setConfirmLock(null)}
          onConfirm={() =>
            void applySetting(
              { votingSystemLocked: confirmLock },
              confirmLock ? "Voting system is now LOCKED." : "Voting system is now UNLOCKED.",
            )
          }
        >
          {confirmLock
            ? "Locking prevents all session starts/resumes and rejects all incoming ballot submissions with HTTP 423 until unlocked."
            : "Unlocking restores normal session activation and voter ballot submission."}
        </ConfirmDialog>
      )}
    </AdminLayout>
  );
}
