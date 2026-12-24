import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import { CategoryBadge, ResultStatusBadge } from "../components/admin/ResultDisplay";
import { formatResultDate } from "../components/admin/result-utils";
import {
  downloadAnalyticsCsv,
  downloadAnalyticsPdf,
  getAnalyticsOverview,
} from "../services/analytics";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import type {
  AnalyticsCategory,
  AnalyticsExportFormat,
  AnalyticsFilters,
  AnalyticsReport,
} from "../types/analytics";
import type { SessionType } from "../types/sessions";
import "./admin-analytics-page.css";

const typeLabels: Record<SessionType, string> = {
  ROUND_1: "Round 1",
  ROUND_2: "Round 2",
  TIE_BREAK: "Tie-break",
  ROUND_2_RUNOFF: "Runoff",
};

const sessionTypes = Object.keys(typeLabels) as SessionType[];

export function AdminAnalyticsPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <AdminAnalyticsContent />;
}

function AdminAnalyticsContent() {
  const [filters, setFilters] = useState<AnalyticsFilters>({});
  const [report, setReport] = useState<AnalyticsReport>();
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [candidatePage, setCandidatePage] = useState(1);
  const [sessionPage, setSessionPage] = useState(1);

  useEffect(() => {
    let active = true;
    void getAnalyticsOverview(filters)
      .then((data) => {
        if (!active) return;
        setReport(data);
        setError("");
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load analytics");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, revision]);

  function updateFilters(next: AnalyticsFilters) {
    setLoading(true);
    setError("");
    setNotice("");
    setCandidatePage(1);
    setSessionPage(1);
    setFilters(next);
  }

  function refresh() {
    setLoading(true);
    setError("");
    setNotice("");
    setRevision((v) => v + 1);
  }

  async function handleCsv(format: AnalyticsExportFormat) {
    if (exporting) return;
    setExporting(`csv-${format}`);
    setError("");
    setNotice("");
    try {
      const filename = await downloadAnalyticsCsv(filters, format);
      setNotice(`Exported ${filename}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "CSV export failed");
    } finally {
      setExporting("");
    }
  }

  async function handlePdf() {
    if (exporting) return;
    setExporting("pdf");
    setError("");
    setNotice("");
    try {
      const filename = await downloadAnalyticsPdf(filters);
      setNotice(`Generated ${filename}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "PDF export failed");
    } finally {
      setExporting("");
    }
  }

  const maxMajorVotes = Math.max(0, ...(report?.majorBreakdown.map((row) => row.votes) ?? []));
  const maxActivityCount = Math.max(0, ...(report?.votingActivity.buckets.map((b) => b.count) ?? []));

  const majorOptions = report?.availableMajors ?? report?.majorBreakdown ?? [];
  const selectedEvent = report?.events.find((e) => e.id === filters.eventId);

  return (
    <AdminLayout title="Analytics & Exports">
      <div className="cc-page-heading">
        <div>
          <p className="cc-eyebrow">Reporting &amp; oversight</p>
          <h1>Analytics &amp; Exports</h1>
          <p>Server-authoritative election metrics, rankings, and verified CSV / PDF exports.</p>
        </div>
        <button className="cc-secondary" disabled={loading} onClick={refresh} type="button">
          Refresh
        </button>
      </div>

      <section className="cc-content-card cc-analytics-filters" aria-label="Analytics filters">
        <label>
          Event
          <select
            value={filters.eventId ?? ""}
            onChange={(e) =>
              updateFilters({
                ...filters,
                eventId: e.target.value || undefined,
                sessionId: undefined,
                majorId: undefined,
              })
            }
          >
            <option value="">All events</option>
            {report?.events.map((event) => (
              <option key={event.id} value={event.id}>{event.name}</option>
            ))}
          </select>
        </label>
        <label>
          Session type
          <select
            value={filters.type ?? ""}
            onChange={(e) =>
              updateFilters({
                ...filters,
                type: (e.target.value || undefined) as SessionType | undefined,
                sessionId: undefined,
              })
            }
          >
            <option value="">All types</option>
            {sessionTypes.map((type) => (
              <option key={type} value={type}>{typeLabels[type]}</option>
            ))}
          </select>
        </label>
        <label>
          Voting session
          <select
            value={filters.sessionId ?? report?.selectedSession?.id ?? ""}
            onChange={(e) =>
              updateFilters({
                ...filters,
                sessionId: e.target.value || undefined,
                majorId: undefined,
              })
            }
          >
            {!report?.sessions.length && <option value="">No sessions</option>}
            {report?.sessions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.eventName} · {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Major
          <select
            value={filters.majorId ?? ""}
            onChange={(e) => updateFilters({ ...filters, majorId: e.target.value || undefined })}
          >
            <option value="">All majors</option>
            {majorOptions.map((major) => (
              <option key={major.majorId} value={major.majorId}>{major.majorName}</option>
            ))}
          </select>
        </label>
        <label>
          Candidate category
          <select
            value={filters.category ?? ""}
            onChange={(e) =>
              updateFilters({
                ...filters,
                category: (e.target.value || undefined) as AnalyticsCategory | undefined,
              })
            }
          >
            <option value="">All categories</option>
            <option value="KING">King</option>
            <option value="QUEEN">Queen</option>
          </select>
        </label>
        <label>
          Result state
          <select
            value={filters.resultState ?? ""}
            onChange={(e) => updateFilters({ ...filters, resultState: e.target.value || undefined })}
          >
            <option value="">All states</option>
            <option value="PROVISIONAL">Provisional</option>
            <option value="READY">Ready</option>
            <option value="TIED">Tied</option>
            <option value="NO_VOTES">No votes</option>
            <option value="CONFIRMED">Confirmed</option>
          </select>
        </label>
      </section>

      {report && (
        <div className="cc-analytics-scope-bar">
          <div className="cc-analytics-scope-tags">
            <strong>Active scope:</strong>
            <span>{selectedEvent?.name ?? report.selectedSession?.eventName ?? "All events"}</span>
            {report.selectedSession && (
              <>
                <span aria-hidden="true">·</span>
                <span>{report.selectedSession.name} ({typeLabels[report.selectedSession.type]})</span>
                <StatusBadge status={report.selectedSession.status} />
              </>
            )}
            <ResultStatusBadge
              status={
                report.resultSummaryLabel === "FINALIZED"
                  ? "CONFIRMED"
                  : report.resultSummaryLabel === "EMPTY"
                    ? "PENDING"
                    : "PROVISIONAL"
              }
              label={report.resultSummaryLabel}
            />
          </div>
          <span>Updated {formatResultDate(report.generatedAt)}</span>
        </div>
      )}

      {error && (
        <div className="cc-content-card" style={{ marginBottom: 16 }}>
          <ErrorState>{error}</ErrorState>
          <div style={{ display: "flex", justifyContent: "center", marginTop: 8 }}>
            <button className="cc-secondary" onClick={refresh} type="button">Retry</button>
          </div>
        </div>
      )}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {loading ? (
        <LoadingState>Loading analytics report…</LoadingState>
      ) : (
        report && (
          <>
            <section className="cc-content-card cc-analytics-export-card" aria-label="Export reports">
              <div className="cc-list-toolbar" style={{ marginBottom: 14 }}>
                <div>
                  <h2>Export Data</h2>
                  <p>Downloads respect active filters and preserve ties without exposing voter identities.</p>
                </div>
                <div className="cc-analytics-export-actions">
                  <button
                    className="cc-primary"
                    disabled={exporting !== ""}
                    onClick={() => void handlePdf()}
                    type="button"
                  >
                    {exporting === "pdf" ? "Generating PDF…" : "Download PDF Report"}
                  </button>
                  <button
                    className="cc-secondary"
                    disabled={exporting !== ""}
                    onClick={() => void handleCsv("results")}
                    type="button"
                  >
                    {exporting === "csv-results" ? "Exporting…" : "Results CSV"}
                  </button>
                  <button
                    className="cc-secondary"
                    disabled={exporting !== ""}
                    onClick={() => void handleCsv("sessions")}
                    type="button"
                  >
                    {exporting === "csv-sessions" ? "Exporting…" : "Sessions CSV"}
                  </button>
                  <button
                    className="cc-secondary"
                    disabled={exporting !== ""}
                    onClick={() => void handleCsv("majors")}
                    type="button"
                  >
                    {exporting === "csv-majors" ? "Exporting…" : "Majors CSV"}
                  </button>
                  <button
                    className="cc-secondary"
                    disabled={exporting !== ""}
                    onClick={() => void handleCsv("events")}
                    type="button"
                  >
                    {exporting === "csv-events" ? "Exporting…" : "Events CSV"}
                  </button>
                </div>
              </div>
            </section>

            <div className="cc-analytics-stats">
              <article className="cc-content-card cc-analytics-stat">
                <h2>Events</h2>
                <strong>{report.overview.totalEvents}</strong>
                <p>{report.overview.activeEvents} active · {report.overview.completedEvents} completed</p>
              </article>
              <article className="cc-content-card cc-analytics-stat">
                <h2>Registered voters</h2>
                <strong>{report.overview.registeredStudents.toLocaleString()}</strong>
                <p>Active student &amp; staff voter accounts</p>
              </article>
              <article className="cc-content-card cc-analytics-stat">
                <h2>Ballots &amp; participants</h2>
                <strong>{report.selectedSession ? report.overview.ballotsCast.toLocaleString() : "—"}</strong>
                <p>
                  {report.selectedSession
                    ? `${report.overview.distinctParticipants.toLocaleString()} distinct participants`
                    : "No session selected"}
                </p>
              </article>
              <article className="cc-content-card cc-analytics-stat">
                <h2>Voter turnout</h2>
                <strong>Unavailable</strong>
                <p>Historical eligible-voter denominator is not recorded</p>
              </article>
            </div>

            <div className="cc-analytics-grid">
              <section className="cc-content-card">
                <div className="cc-list-toolbar">
                  <div>
                    <h2>Major Analytics</h2>
                    <p>
                      Candidate selections grouped by major for the selected session
                      {filters.category && report.selectedSession?.type === "ROUND_1"
                        ? " (major participant counts reflect all categories in that major)"
                        : ""}
                    </p>
                  </div>
                </div>
                {report.majorBreakdown.length > 0 ? (
                  <div className="cc-analytics-bars">
                    {report.majorBreakdown.map((major) => (
                      <div key={major.majorId}>
                        <div className="cc-analytics-bar-head">
                          <span>
                            <strong>{major.majorName}</strong>
                            <small>
                              {major.candidateCount} candidates · {major.confirmedWinners} confirmed
                              {major.participants !== null ? ` · ${major.participants} participants` : ""}
                            </small>
                          </span>
                          <strong>{major.votes.toLocaleString()}</strong>
                        </div>
                        <div className="cc-analytics-track is-gold" aria-hidden="true">
                          <span style={{ width: `${maxMajorVotes ? (major.votes / maxMajorVotes) * 100 : 0}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState>No major vote distribution is available for this selection.</EmptyState>
                )}
              </section>

              <section className="cc-content-card">
                <div className="cc-list-toolbar">
                  <div>
                    <h2>Voting Activity</h2>
                    <p>{report.votingActivity.note}</p>
                  </div>
                </div>
                {report.votingActivity.available ? (
                  <div className="cc-analytics-bars">
                    {report.votingActivity.buckets.map((bucket) => (
                      <div key={bucket.bucketStart}>
                        <div className="cc-analytics-bar-head">
                          <span>{formatResultDate(bucket.bucketStart)}</span>
                          <strong>{bucket.count.toLocaleString()}</strong>
                        </div>
                        <div className="cc-analytics-track" aria-hidden="true">
                          <span
                            style={{ width: `${maxActivityCount ? (bucket.count / maxActivityCount) * 100 : 0}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState>
                    Time-series voting activity is unavailable for this selection. No timestamps are fabricated.
                  </EmptyState>
                )}
              </section>
            </div>

            <section className="cc-content-card cc-analytics-section">
              <div className="cc-list-toolbar">
                <div>
                  <h2>Candidate Analytics &amp; Rankings</h2>
                  <p>
                    {report.overview.confirmedWinners} confirmed · {report.overview.unresolvedTies} unresolved{" "}
                    {report.overview.unresolvedTies === 1 ? "tie" : "ties"} · Equal votes share a rank
                  </p>
                </div>
                <ResultStatusBadge
                  status={
                    report.isFinalized
                      ? "CONFIRMED"
                      : report.resultSummaryLabel === "EMPTY"
                        ? "PENDING"
                        : "PROVISIONAL"
                  }
                  label={report.resultSummaryLabel}
                />
              </div>
              {report.candidates.length > 0 ? (() => {
                const pagedCandidates = paginateRows(report.candidates, candidatePage, TABLE_PAGE_SIZE);
                return (
                <>
                <DataTable label="Candidate analytics rankings">
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">Candidate</th>
                      <th scope="col">Major</th>
                      <th scope="col">Category</th>
                      <th scope="col">Votes</th>
                      <th scope="col">Share</th>
                      <th scope="col">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedCandidates.items.map((row) => (
                      <tr
                        className={
                          row.confirmedWinner
                            ? "cc-results-row-winner"
                            : row.isTied
                              ? "cc-results-row-tied"
                              : undefined
                        }
                        key={`${row.sessionId}:${row.id}`}
                      >
                        <td>
                          <span className={`cc-results-rank${row.rank === 1 ? " is-first" : ""}`}>
                            {row.rank !== null ? `#${row.rank}` : "—"}
                          </span>
                        </td>
                        <td>
                          <div className="cc-results-candidate">
                            <strong>{row.name}</strong>
                            <small>Bib {row.bibNumber}</small>
                          </div>
                        </td>
                        <td>{row.majorName}</td>
                        <td><CategoryBadge category={row.category} /></td>
                        <td><strong>{row.votes.toLocaleString()}</strong></td>
                        <td>{row.voteShare !== null ? `${(row.voteShare * 100).toFixed(1)}%` : "—"}</td>
                        <td>
                          {row.confirmedWinner ? (
                            <ResultStatusBadge status="CONFIRMED" label="Confirmed winner" />
                          ) : row.isTied ? (
                            <ResultStatusBadge status="TIED" label="Tied" />
                          ) : (
                            <ResultStatusBadge status={row.resultState} />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
                <TablePagination
                  page={pagedCandidates.page}
                  total={pagedCandidates.total}
                  onPageChange={setCandidatePage}
                  label="Candidate analytics pagination"
                />
                </>
                );
              })() : (
                <EmptyState>No candidates match the selected analytics filters.</EmptyState>
              )}
            </section>

            <section className="cc-content-card cc-analytics-section">
              <div className="cc-list-toolbar">
                <div>
                  <h2>Session Analytics</h2>
                  <p>Ballots cast and distinct participants across matching sessions</p>
                </div>
              </div>
              {report.sessions.length > 0 ? (() => {
                const pagedSessions = paginateRows(report.sessions, sessionPage, TABLE_PAGE_SIZE);
                return (
                <>
                <DataTable label="Session analytics summary">
                  <thead>
                    <tr>
                      <th scope="col">Session</th>
                      <th scope="col">Event</th>
                      <th scope="col">Type</th>
                      <th scope="col">Status</th>
                      <th scope="col">Ballots</th>
                      <th scope="col">Participants</th>
                      <th scope="col">Confirmed</th>
                      <th scope="col">Ties</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedSessions.items.map((session) => (
                      <tr key={session.id}>
                        <td><strong>{session.name}</strong></td>
                        <td>{session.eventName}</td>
                        <td>{typeLabels[session.type]}</td>
                        <td><StatusBadge status={session.status} /></td>
                        <td>{session.ballotsCast.toLocaleString()}</td>
                        <td>{session.distinctParticipants.toLocaleString()}</td>
                        <td>{session.confirmedWinners}</td>
                        <td>{session.unresolvedTies}</td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
                <TablePagination
                  page={pagedSessions.page}
                  total={pagedSessions.total}
                  onPageChange={setSessionPage}
                  label="Session analytics pagination"
                />
                </>
                );
              })() : (
                <EmptyState>No voting sessions match the selected filters.</EmptyState>
              )}
            </section>

            {report.limitations.length > 0 && (
              <section className="cc-results-note is-warning" aria-label="Data limitations">
                <strong>Data Integrity &amp; Limitations</strong>
                <ul className="cc-analytics-limitations">
                  {report.limitations.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )
      )}
    </AdminLayout>
  );
}
