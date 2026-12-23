import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import {
  IconAward,
  IconClose,
  IconLock,
  IconLogout,
  IconPerson,
  IconSchedule,
  IconShieldLock,
  IconTimer,
} from "../components/icons/StitchIcons";
import {
  getAccessToken,
  getAuthenticatedUser,
  listActiveMajors,
  logoutSession,
} from "../services/auth";
import {
  unifiedElectionApi,
  type VoterUnifiedSession,
} from "../services/unified-election";
import type { MajorOption } from "../types/auth";
import "./unified-voting.css";

function formatRemaining(deadlineAt: string | null, now: number): string {
  if (!deadlineAt) return "--:--:--";
  const ms = Math.max(0, new Date(deadlineAt).getTime() - now);
  const totalSecs = Math.ceil(ms / 1000);
  const h = String(Math.floor(totalSecs / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSecs / 60) % 60)).padStart(2, "0");
  const s = String(totalSecs % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

export function VotingHubPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  return <VotingHubContent />;
}

function VotingHubContent() {
  const navigate = useNavigate();
  const user = getAuthenticatedUser();
  const [sessions, setSessions] = useState<VoterUnifiedSession[]>([]);
  const [submittedIds, setSubmittedIds] = useState<Set<string>>(new Set());
  const [majors, setMajors] = useState<MajorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiUnavailable, setApiUnavailable] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      unifiedElectionApi.voterSessions(),
      listActiveMajors().catch(() => [] as MajorOption[]),
    ])
      .then(async ([sess, activeMajors]) => {
        if (!active) return;
        setSessions(sess);
        setMajors(activeMajors);
        const statuses = await Promise.all(
          sess.map(async (s) => {
            try {
              const res = await unifiedElectionApi.voterParticipation(s.id);
              return res.submitted ? s.id : null;
            } catch {
              return null;
            }
          }),
        );
        if (active) {
          setSubmittedIds(new Set(statuses.filter((id): id is string => Boolean(id))));
        }
      })
      .catch(() => {
        if (active) setApiUnavailable(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const isStaff = user?.role === "STAFF";
  const majorSession = sessions.find((s) => s.electionMode === "BY_MAJOR");
  const wholeSession = sessions.find((s) => s.electionMode === "WHOLE");
  const majorDone = majorSession ? submittedIds.has(majorSession.id) : false;
  const wholeDone = wholeSession ? submittedIds.has(wholeSession.id) : false;

  function signOut() {
    void logoutSession().finally(() => {
      navigate("/login", { replace: true });
    });
  }

  return (
    <div className="st-voter-page">
      <div className="st-voter-shell">
        <header className="st-voter-header">
          <div className="st-voter-topbar">
            <div className="st-voter-profile-wrap">
              <button
                type="button"
                className="st-circle-btn"
                aria-label="Account menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
              >
                <IconPerson width={20} height={20} />
              </button>
              {menuOpen && (
                <div className="st-voter-menu" role="menu">
                  <div className="st-voter-menu-meta">
                    <strong>{user?.name ?? "Voter"}</strong>
                    <small>
                      {isStaff
                        ? [user?.departmentName, user?.position].filter(Boolean).join(" · ") || "Staff"
                        : user?.rollNumber ?? "Student"}
                    </small>
                  </div>
                  {(user?.role === "ADMIN" || user?.role === "SUPER_ADMIN") && (
                    <Link to="/admin/dashboard" onClick={() => setMenuOpen(false)}>
                      Admin Console
                    </Link>
                  )}
                  <button type="button" className="is-danger" onClick={signOut}>
                    <IconLogout width={16} height={16} />
                    Sign out
                  </button>
                </div>
              )}
            </div>

            <span role="status" className="st-privacy-pill">
              <IconShieldLock width={16} height={16} />
              <span>Privacy Active</span>
            </span>
          </div>

          <div>
            <h1 className="st-voter-display">Select Your Ballot</h1>
            <p className="st-voter-sub">
              Cast your vote in the open session. Results remain sealed until the gala ceremony.
            </p>
          </div>
        </header>

        <main className="st-voter-main">
          {apiUnavailable && (
            <p className="st-voter-error" role="note">
              Voting sessions could not be loaded right now. Please try again in a moment.
            </p>
          )}

          {/* Session 1: Major King & Queen (BY_MAJOR) */}
          <article className="st-hub-card">
            <div className="st-hub-card-top">
              {isStaff ? (
                <span className="st-status-chip is-upcoming">Students Only</span>
              ) : majorSession ? (
                <span className="st-status-chip is-open">
                  <span aria-hidden="true" />
                  {majorDone ? "Submitted" : "Open Now"}
                </span>
              ) : (
                <span className="st-status-chip is-upcoming">
                  {loading ? "Checking…" : wholeSession ? "Inactive Mode" : "Upcoming"}
                </span>
              )}
              <IconAward width={22} height={22} style={{ color: !isStaff && majorSession ? "#c8a96a" : "#5f6e84" }} />
            </div>

            <div>
              <h2>Major King &amp; Queen</h2>
              <p>
                Vote for your department&apos;s King and Queen representatives using candidate selection or contestant numbers.
              </p>
            </div>

            {!isStaff && majorSession && (
              <div className="st-gold-timer" aria-label="Voting countdown">
                <span className="st-gold-timer-label">
                  <IconTimer width={18} height={18} />
                  <span>Voting closes in</span>
                </span>
                <span className="st-gold-timer-clock">
                  {formatRemaining(majorSession.deadlineAt, now)}
                </span>
              </div>
            )}

            {isStaff ? (
              <button
                className="st-btn-secondary"
                type="button"
                disabled
                title="Staff accounts are eligible to vote in The Whole King & Queen session only."
              >
                Staff vote in Whole Mode only
              </button>
            ) : majorSession && !majorDone ? (
              <Link className="st-btn-primary" to={`/vote/unified/${majorSession.id}`}>
                Vote Now
              </Link>
            ) : majorDone ? (
              <button className="st-btn-primary" disabled type="button">
                Completed
              </button>
            ) : (
              <button
                className="st-btn-secondary"
                type="button"
                disabled
                title={wholeSession ? "Whole King & Queen mode is currently active." : "Waiting for election committee to start this session."}
              >
                {wholeSession ? "Unavailable while Whole Mode is Active" : "Opens Soon"}
              </button>
            )}
          </article>

          {/* Session 2: The Whole King & Queen (WHOLE) */}
          <article className="st-hub-card">
            <div className="st-hub-card-top">
              {wholeSession ? (
                <span className="st-status-chip is-open">
                  <span aria-hidden="true" />
                  {wholeDone ? "Submitted" : "Open Now"}
                </span>
              ) : (
                <span className="st-status-chip is-upcoming">
                  {loading ? "Checking…" : "Upcoming"}
                </span>
              )}
              <IconSchedule width={22} height={22} style={{ color: wholeSession ? "#c8a96a" : "#5f6e84" }} />
            </div>

            <div>
              <h2>The Whole King &amp; Queen</h2>
              <p>
                Select the overall university King and Queen across all participating engineering majors.
              </p>
            </div>

            {wholeSession && (
              <div className="st-gold-timer" aria-label="Voting countdown">
                <span className="st-gold-timer-label">
                  <IconTimer width={18} height={18} />
                  <span>Voting closes in</span>
                </span>
                <span className="st-gold-timer-clock">
                  {formatRemaining(wholeSession.deadlineAt, now)}
                </span>
              </div>
            )}

            {wholeSession && !wholeDone ? (
              <Link className="st-btn-primary" to={`/vote/unified/${wholeSession.id}`}>
                Vote Now
              </Link>
            ) : wholeDone ? (
              <button className="st-btn-primary" disabled type="button">
                Completed
              </button>
            ) : (
              <button
                className="st-btn-secondary"
                type="button"
                onClick={() => setPreviewOpen(true)}
              >
                Preview Majors
              </button>
            )}
          </article>
        </main>

        <footer className="st-voter-footer">
          <div className="st-voter-assurance">
            <IconLock width={15} height={15} />
            <span>Anonymous &amp; Separated Ballot</span>
          </div>
        </footer>
      </div>

      {previewOpen && (
        <div
          className="st-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Participating majors"
          onClick={() => setPreviewOpen(false)}
        >
          <div className="st-modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="st-hub-card-top">
              <h2 style={{ margin: 0, fontFamily: "Playfair Display, Georgia, serif", fontSize: 22 }}>
                Participating Majors
              </h2>
              <button
                type="button"
                className="st-circle-btn"
                style={{ width: 40, height: 40 }}
                aria-label="Close preview"
                onClick={() => setPreviewOpen(false)}
              >
                <IconClose width={18} height={18} />
              </button>
            </div>
            {majors.length === 0 ? (
              <p className="st-voter-sub">No active majors loaded yet.</p>
            ) : (
              <div className="st-candidate-list">
                {majors.map((m) => (
                  <div className="st-summary-row" key={m.id}>
                    <div>
                      <strong style={{ display: "block", fontSize: 15 }}>{m.code}</strong>
                      <small style={{ color: "#5f6e84" }}>{m.name}</small>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              className="st-btn-primary"
              onClick={() => setPreviewOpen(false)}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
