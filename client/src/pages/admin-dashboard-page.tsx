import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  DataTable,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  StatusBadge,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import { getCategoryTitles } from "../components/admin/result-utils";
import { getMajorBadgeStyle } from "../lib/major-badge";
import { EventManagementSection } from "../components/admin/EventManagementSection";
import {
  IconBallot,
  IconCheck,
  IconEye,
  IconEyeOff,
  IconHowToReg,
  IconTimer,
  IconTrendingUp,
  IconZoomIn,
} from "../components/icons/StitchIcons";
import { canAdminWrite, getAccessToken, getAuthenticatedUser } from "../services/auth";
import { useSessionAutoComplete } from "../hooks/use-session-auto-complete";
import {
  useGetControlQuery,
  useGetDashboardQuery,
  useGetSessionsQuery,
  useTransitionSessionMutation,
} from "../store/api";
import { MotionKpiCard } from "../components/motion/MotionPrimitives";
import type {
  DashboardSession,
  DashboardType,
} from "../types/dashboard";
import "./admin-dashboard-page.css";

const typeLabels: Record<DashboardType, string> = {
  ROUND_1: "Round 1",
  ROUND_2: "Round 2",
  TIE_BREAK: "Tie-break",
  ROUND_2_RUNOFF: "Runoff",
};
const dateTime = (value: string) => new Date(value).toLocaleString();
const shortTime = (value: string) =>
  new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const formatState = (value: string) =>
  value.charAt(0) + value.slice(1).toLowerCase().replaceAll("_", " ");

function remaining(session: DashboardSession, now: number) {
  const ms =
    session.status === "RUNNING" && session.deadlineAt
      ? Math.max(0, new Date(session.deadlineAt).getTime() - now)
      : session.status === "PAUSED"
        ? session.remainingMs ?? 0
        : 0;
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 3600)
    .toString()
    .padStart(2, "0")}:${Math.floor((seconds / 60) % 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

function SessionCountdown({ session }: { session: DashboardSession }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (session.status !== "RUNNING") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session.status]);
  return <>{remaining(session, now)}</>;
}

function resultPath(_type: DashboardType) {
  void _type;
  return "/admin/unified";
}

function DashboardContent({ canWrite }: { canWrite: boolean }) {
  const [details, setDetails] = useState(false);
  const [blurResults, setBlurResults] = useState(false);
  const [leaderboardPage, setLeaderboardPage] = useState(1);
  const [toggleError, setToggleError] = useState("");
  const [toggleBusy, setToggleBusy] = useState<string>("");

  const {
    data,
    isLoading: loading,
    isFetching,
    error: dashboardError,
    fulfilledTimeStamp,
    refetch: refetchDashboard,
  } = useGetDashboardQuery();
  const { data: control, refetch: refetchControl } = useGetControlQuery();
  const { data: unifiedSessions = [], refetch: refetchSessions } = useGetSessionsQuery();
  const [transitionSession] = useTransitionSessionMutation();

  const error =
    dashboardError && "message" in dashboardError && typeof dashboardError.message === "string"
      ? dashboardError.message
      : dashboardError
        ? "Could not load the dashboard"
        : "";
  const updatedAt = fulfilledTimeStamp ? new Date(fulfilledTimeStamp) : new Date();

  useSessionAutoComplete(unifiedSessions, canWrite, () => {
    void refetchDashboard();
    void refetchControl();
    void refetchSessions();
  });

  function refresh() {
    setToggleError("");
    void refetchDashboard();
    void refetchControl();
    void refetchSessions();
  }

  async function toggleUnified(session: { id: string; name: string; status: string }) {
    if (toggleBusy) return;
    setToggleBusy(session.id);
    setToggleError("");
    try {
      const action =
        session.status === "RUNNING"
          ? "pause"
          : session.status === "PAUSED"
            ? "resume"
            : session.status === "READY" || session.status === "DRAFT"
              ? "start"
              : null;
      if (!action) {
        setToggleError(`Session "${session.name}" is ${session.status} and cannot be toggled directly.`);
        return;
      }
      await transitionSession({ sessionId: session.id, action }).unwrap();
    } catch (cause) {
      const msg =
        cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string"
          ? cause.message
          : cause instanceof Error
            ? cause.message
            : "Could not change session state";
      setToggleError(msg);
    } finally {
      setToggleBusy("");
    }
  }

  const session = data?.selectedSession;
  const titles = getCategoryTitles(session);
  const maxVotes = Math.max(0, ...(data?.votesByMajor.map((row) => row.votes) ?? []));
  const totalMajorVotes = (data?.votesByMajor ?? []).reduce((sum, r) => sum + r.votes, 0);

  const majorSession = unifiedSessions.find((s) => s.electionMode === "BY_MAJOR");
  const wholeSession = unifiedSessions.find((s) => s.electionMode === "WHOLE");

  return (
    <AdminLayout title="Dashboard Overview">
      <div className="cc-page-heading">
        <div>
          <h1>Dashboard Overview &amp; Live Monitor</h1>
          <p>Ballot telemetry, major totals, and session controls for the 2026 University Gala.</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "#5f6e84", fontVariantNumeric: "tabular-nums" }}>
            Updated: {updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
          <button className="cc-secondary" type="button" onClick={refresh} disabled={loading || isFetching}>
            {isFetching ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingState>Loading dashboard…</LoadingState>
      ) : error ? (
        <>
          <ErrorState>{error}</ErrorState>
          <button className="cc-secondary" style={{ alignSelf: "flex-start" }} type="button" onClick={refresh}>
            Retry
          </button>
        </>
      ) : (
        data && (
          <>
            <EventManagementSection canWrite={canWrite} onEventsChanged={refresh} />
            {/* 4 KPI Cards */}
            <section aria-label="Key metrics" className="cc-dashboard-stats">
              <MotionKpiCard index={0} className="cc-content-card cc-dashboard-stat">
                <div className="st-kpi-head">
                  <h2>Total Registered Voters</h2>
                  <span className="st-kpi-icon is-slate" aria-hidden="true">
                    <IconHowToReg width={18} height={18} />
                  </span>
                </div>
                <div>
                  <strong className="st-kpi-num">{data.summary.registeredStudents.toLocaleString()}</strong>
                  <p>Active student &amp; staff voter accounts</p>
                </div>
              </MotionKpiCard>

              <MotionKpiCard index={1} className="cc-content-card cc-dashboard-stat">
                <div className="st-kpi-head">
                  <h2>Total Votes Cast</h2>
                  <span className="st-kpi-icon is-gold" aria-hidden="true">
                    <IconBallot width={18} height={18} />
                  </span>
                </div>
                <div>
                  <strong className="st-kpi-num">
                    {session ? data.summary.ballotsCast.toLocaleString() : "—"}
                  </strong>
                  <p>
                    {session
                      ? `${data.summary.participants.toLocaleString()} distinct participants`
                      : "No session selected"}
                  </p>
                </div>
              </MotionKpiCard>

              <MotionKpiCard index={2} className="cc-content-card cc-dashboard-stat">
                <div className="st-kpi-head">
                  <h2>Active Voting Session</h2>
                  <span className="st-kpi-icon is-green" aria-hidden="true">
                    <IconTimer width={18} height={18} />
                  </span>
                </div>
                <div>
                  <strong className="st-kpi-text">{data.activeSession?.name ?? "None active"}</strong>
                  <p className={data.activeSession ? "is-gold" : undefined}>
                    {data.activeSession ? (
                      <>Closes in <SessionCountdown session={data.activeSession} /></>
                    ) : (
                      "No active session in selection"
                    )}
                  </p>
                </div>
              </MotionKpiCard>

              <MotionKpiCard index={3} className="cc-content-card cc-dashboard-stat">
                <div className="st-kpi-head">
                  <h2>Voter Turnout (%)</h2>
                  <span className="st-kpi-icon is-gold" aria-hidden="true">
                    <IconTrendingUp width={18} height={18} />
                  </span>
                </div>
                <div>
                  {typeof data.summary.turnoutPercent === "number" ? (
                    <>
                      <strong className="st-kpi-num">{data.summary.turnoutPercent.toFixed(1)}%</strong>
                      <p style={{ color: "#005236" }}>Of active registered voters</p>
                    </>
                  ) : (
                    <>
                      <strong className="st-kpi-text">Unavailable</strong>
                      <p>No active voting session selected</p>
                    </>
                  )}
                </div>
              </MotionKpiCard>
            </section>

            {/* 12-Col Main Split: Left 8 Cols + Right 4 Cols */}
            <div className="cc-dashboard-grid">
              <div className="cc-dashboard-primary">
                {/* Votes by Major */}
                <section className="cc-content-card">
                  <div className="cc-list-toolbar">
                    <div>
                      <h2>Votes by Major</h2>
                      <p>Candidate selections grouped by engineering department</p>
                    </div>
                    <span className="st-total-pill">{totalMajorVotes.toLocaleString()} Total</span>
                  </div>

                  {data.votesByMajor.length ? (
                    <div className="st-major-bars">
                      {data.votesByMajor.map((row, idx) => (
                        <div className="st-major-bar-row" key={row.majorId}>
                          <span className="st-major-bar-name">{row.majorName}</span>
                          <div className="st-major-bar-track" aria-hidden="true">
                            <div
                              className={`st-major-bar-fill${idx % 2 === 1 ? " is-gold" : ""}`}
                              style={{ width: `${maxVotes ? (row.votes / maxVotes) * 100 : 0}%` }}
                            />
                          </div>
                          <span className="st-major-bar-count">{row.votes.toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <EmptyState>No vote distribution available.</EmptyState>
                  )}
                </section>

                {/* Live Candidate Leaderboard */}
                <section id="live-results" className="cc-content-card">
                  <div className="cc-list-toolbar">
                    <div>
                      <h2>Live Candidate Leaderboard</h2>
                      <p>Top-ranked {titles.pair} candidates · Ties share a rank</p>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <button
                        type="button"
                        className={blurResults ? "cc-primary" : "cc-secondary"}
                        aria-pressed={blurResults}
                        onClick={() => setBlurResults((b) => !b)}
                      >
                        {blurResults ? <IconEye width={18} height={18} /> : <IconEyeOff width={18} height={18} />}
                        <span>{blurResults ? "Show Live Results" : "Hide/Blur Live Results"}</span>
                      </button>
                      <Link className="cc-primary" to="/admin/leaderboard">
                        <IconZoomIn width={18} height={18} />
                        <span>Zoom In</span>
                      </Link>
                    </div>
                  </div>

                  {data.leaderboard.length ? (() => {
                    const pagedLeaderboard = paginateRows(data.leaderboard, leaderboardPage, TABLE_PAGE_SIZE);
                    return (
                    <>
                    <DataTable label="Live candidate leaderboard">
                      <thead>
                        <tr>
                          <th>Rank</th>
                          <th>Candidate</th>
                          <th>Title</th>
                          <th>Major</th>
                          <th style={{ textAlign: "right" }}>Votes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedLeaderboard.items.map((row) => {
                          const rowTitle = row.category === "KING" ? titles.king : titles.queen;
                          const bib = row.bibNumber.replace(/^#/, "");
                          return (
                          <tr key={row.id}>
                            <td className="cc-tabular" style={{ fontWeight: 700, color: row.rank === 1 ? "#402d00" : "#5f6e84" }}>
                              {row.rank !== null ? `#${row.rank}` : "—"}
                            </td>
                            <td className={blurResults ? "st-result-blur" : undefined} style={{ fontWeight: 600 }}>
                              {rowTitle ? `${rowTitle} #${bib} — ${row.name}` : `#${bib} — ${row.name}`}
                            </td>
                            <td>
                              {rowTitle ? (
                                <span className={`cc-code${row.rank === 1 ? "" : " is-navy"}`}>
                                  {rowTitle}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td style={{ color: "#5f6e84" }}>
                              {session?.electionMode === "WHOLE" ? (
                                <span
                                  className="cc-code"
                                  style={getMajorBadgeStyle(row.majorBadgeStyle)}
                                >
                                  {row.majorName}
                                </span>
                              ) : (
                                row.majorName
                              )}
                            </td>
                            <td className={`cc-tabular${blurResults ? " st-result-blur" : ""}`} style={{ textAlign: "right", fontWeight: 700 }}>
                              {row.votes.toLocaleString()}
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </DataTable>
                    <TablePagination
                      page={pagedLeaderboard.page}
                      total={pagedLeaderboard.total}
                      onPageChange={setLeaderboardPage}
                      label="Leaderboard pagination"
                    />
                    </>
                    );
                  })() : (
                    <EmptyState>No candidates available for this selection.</EmptyState>
                  )}
                </section>
              </div>

              <div className="cc-dashboard-secondary">
                {/* Quick Session Controls */}
                <section className="cc-content-card">
                  <div className="cc-list-toolbar">
                    <div>
                      <h2>Quick Session Controls</h2>
                      <p>Open or pause voting sessions with active-mode mutual exclusion</p>
                    </div>
                  </div>

                  {toggleError && <ErrorState>{toggleError}</ErrorState>}

                  <div className="st-control-list">
                    {[
                      { label: "Session 1: Major King & Queen", mode: "BY_MAJOR" as const, sess: majorSession },
                      { label: "Session 2: The Whole King & Queen", mode: "WHOLE" as const, sess: wholeSession },
                    ].map(({ label, mode, sess }) => {
                      const isOpen = sess?.status === "RUNNING";
                      const isPaused = sess?.status === "PAUSED";
                      const blockedByOther = Boolean(
                        control?.votingSystemLocked || (control?.activeMode && control.activeMode !== mode),
                      );
                      const canToggle = Boolean(sess && ["DRAFT", "READY", "RUNNING", "PAUSED"].includes(sess.status));
                      return (
                        <div className="st-control-card" key={mode}>
                          <div>
                            <strong>{label}</strong>
                            <small className={isOpen ? "is-open" : isPaused ? "is-paused" : undefined}>
                              {sess
                                ? isOpen
                                  ? "Live • Accepting ballots"
                                  : isPaused
                                    ? "Paused • Mode reserved"
                                    : blockedByOther
                                      ? `Blocked by ${control?.activeMode ?? "system lock"}`
                                      : sess.status === "DRAFT" || sess.status === "READY"
                                        ? "Ready to start"
                                        : sess.status === "COMPLETED"
                                          ? "Ended"
                                          : `${formatState(sess.status)}`
                                : "No event created yet"}
                            </small>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            className="st-switch"
                            aria-checked={isOpen}
                            aria-label={`Toggle ${label}`}
                            disabled={!canWrite || !canToggle || toggleBusy !== "" || (blockedByOther && !isOpen)}
                            onClick={() => sess && void toggleUnified(sess)}
                          >
                            <span className="st-switch-thumb">
                              {isOpen && <IconCheck width={11} height={11} />}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {session && (
                    <div className="cc-dashboard-actions">
                      <button className="cc-secondary" type="button" onClick={() => setDetails(true)}>
                        Session details
                      </button>
                      <Link className="cc-secondary" to="/admin/unified">Manage Events</Link>
                      {session.status === "COMPLETED" && (
                        <Link className="cc-secondary" to={resultPath(session.type)}>View results</Link>
                      )}
                    </div>
                  )}
                </section>

                {/* Recent System Activity */}
                <section className="cc-content-card cc-dashboard-activity">
                  <div className="cc-list-toolbar">
                    <div>
                      <h2>Recent System Activity</h2>
                      <p>Recorded milestones for the selected session</p>
                    </div>
                  </div>
                  {data.recentActivity.length ? (
                    <ul>
                      {data.recentActivity.map((item, idx) => (
                        <li key={`${item.kind}-${item.at}-${idx}`}>
                          <div>
                            <strong>{formatState(item.kind)}</strong>
                            <small>{item.sessionName}</small>
                          </div>
                          <time dateTime={item.at}>{shortTime(item.at)}</time>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <EmptyState>No session milestones available.</EmptyState>
                  )}
                </section>
              </div>
            </div>

            {details && session && (
              <FormDrawer title="Session details" onClose={() => setDetails(false)}>
                <div className="cc-dashboard-detail">
                  <h3 style={{ margin: 0 }}>{session.name}</h3>
                  <StatusBadge status={session.status} />
                  <dl>
                    <dt>Event</dt>
                    <dd>{session.eventName}</dd>
                    <dt>Type</dt>
                    <dd>{typeLabels[session.type]}</dd>
                    <dt>Created</dt>
                    <dd>{dateTime(session.createdAt)}</dd>
                    {(session.status === "RUNNING" || session.status === "PAUSED") && (
                      <>
                        <dt>Remaining</dt>
                        <dd className="cc-tabular"><SessionCountdown session={session} /></dd>
                      </>
                    )}
                  </dl>
                  <div className="cc-dashboard-actions">
                    <Link className="cc-secondary" to={`/admin/sessions?eventId=${session.eventId}`}>
                      Legacy Sessions
                    </Link>
                    <Link className="cc-primary" to="/admin/unified">Unified Events</Link>
                  </div>
                </div>
              </FormDrawer>
            )}
          </>
        )
      )}
    </AdminLayout>
  );
}

export function AdminDashboardPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <DashboardContent canWrite={canAdminWrite(user)} />;
}
