import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  StatusBadge,
} from "../components/admin/AdminControls";
import {
  CategoryBadge,
  ResultStatusBadge,
  ResultsTabs,
} from "../components/admin/ResultDisplay";
import { formatResultDate, rankByVotes } from "../components/admin/result-utils";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { listSessions } from "../services/sessions";
import type { VotingSession } from "../types/sessions";
import {
  confirmRoundOneWinner,
  getRoundOneResults,
  isHttpConflict,
  refreshRoundOneResults,
} from "../services/round-one-results";
import type {
  RoundOneMajorResults,
  RoundOneResultCandidate,
  RoundOneResultCategory,
  RoundOneResultScope,
} from "../types/round-one-results";

const sessionPageSize = 100;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

async function listCompletedRoundOneSessions(): Promise<VotingSession[]> {
  const first = await listSessions({
    page: 1,
    pageSize: sessionPageSize,
    search: "",
    type: "ROUND_1",
    status: "COMPLETED",
  });
  const sessions = [...first.sessions];
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const result = await listSessions({
      page,
      pageSize: sessionPageSize,
      search: "",
      type: "ROUND_1",
      status: "COMPLETED",
    });
    sessions.push(...result.sessions);
  }
  return sessions.filter((session) => session.type === "ROUND_1" && session.status === "COMPLETED");
}

type ConfirmTarget = {
  major: RoundOneMajorResults["major"];
  scope: RoundOneResultScope;
  candidate: RoundOneResultCandidate;
};

export function RoundOneResultsPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <RoundOneResultsContent />;
}

function RoundOneResultsContent() {
  const [sessions, setSessions] = useState<VotingSession[]>([]);
  const [eventFilter, setEventFilter] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [majorFilter, setMajorFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"" | RoundOneResultCategory>("");
  const [results, setResults] = useState<RoundOneMajorResults[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingScope, setPendingScope] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [detailScope, setDetailScope] = useState<{ major: RoundOneMajorResults["major"]; scope: RoundOneResultScope } | null>(null);
  const actionRef = useRef(false);
  const resultsRequestRef = useRef(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadSessions, setReloadSessions] = useState(0);

  useEffect(() => {
    let current = true;
    void listCompletedRoundOneSessions()
      .then((items) => {
        if (!current) return;
        setSessions(items);
        setSessionId((selected) => (items.some((item) => item.id === selected) ? selected : items[0]?.id ?? ""));
        setError("");
      })
      .catch((cause: unknown) => {
        if (current) setError(errorMessage(cause));
      })
      .finally(() => {
        if (current) setSessionsLoading(false);
      });
    return () => {
      current = false;
    };
  }, [reloadSessions]);

  const eventOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const session of sessions) map.set(session.eventId, session.eventName);
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [sessions]);

  const visibleSessions = useMemo(
    () => (eventFilter ? sessions.filter((session) => session.eventId === eventFilter) : sessions),
    [sessions, eventFilter],
  );

  const selectedSession = useMemo(
    () => visibleSessions.find((session) => session.id === sessionId) ?? sessions.find((session) => session.id === sessionId),
    [visibleSessions, sessions, sessionId],
  );

  const loadResults = useCallback(async (selectedSessionId: string) => {
    const requestId = resultsRequestRef.current + 1;
    resultsRequestRef.current = requestId;
    if (!selectedSessionId) {
      setResults([]);
      return;
    }
    setResultsLoading(true);
    setError("");
    try {
      const nextResults = await getRoundOneResults(selectedSessionId);
      if (resultsRequestRef.current === requestId) setResults(nextResults);
    } catch (cause: unknown) {
      if (resultsRequestRef.current === requestId) {
        setResults([]);
        setError(errorMessage(cause));
      }
    } finally {
      if (resultsRequestRef.current === requestId) setResultsLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadResults(sessionId));
  }, [loadResults, sessionId]);

  const majorOptions = useMemo(() => results.map((entry) => entry.major), [results]);

  const filteredResults = useMemo(() => {
    return results
      .filter((entry) => !majorFilter || entry.major.id === majorFilter)
      .map((entry) => ({
        major: entry.major,
        categories: entry.categories.filter((scope) => !categoryFilter || scope.category === categoryFilter),
      }))
      .filter((entry) => entry.categories.length > 0);
  }, [results, majorFilter, categoryFilter]);

  const summary = useMemo(() => {
    let scopes = 0;
    let confirmed = 0;
    let tied = 0;
    let ready = 0;
    for (const entry of filteredResults) {
      for (const scope of entry.categories) {
        scopes += 1;
        if (scope.status === "CONFIRMED") confirmed += 1;
        else if (scope.status === "TIED") tied += 1;
        else if (scope.status === "READY") ready += 1;
      }
    }
    return { scopes, confirmed, tied, ready };
  }, [filteredResults]);

  function handleEventChange(nextEventId: string) {
    setEventFilter(nextEventId);
    setMajorFilter("");
    setNotice("");
    const matching = nextEventId ? sessions.filter((session) => session.eventId === nextEventId) : sessions;
    const nextSessionId = matching.some((session) => session.id === sessionId) ? sessionId : matching[0]?.id ?? "";
    if (nextSessionId !== sessionId) {
      resultsRequestRef.current += 1;
      setConfirmTarget(null);
      setDetailScope(null);
      setResults([]);
      setSessionId(nextSessionId);
    }
  }

  function handleSessionChange(nextSessionId: string) {
    resultsRequestRef.current += 1;
    setMajorFilter("");
    setConfirmTarget(null);
    setDetailScope(null);
    setNotice("");
    setResults([]);
    setSessionId(nextSessionId);
  }

  async function handleRefresh() {
    if (!sessionId || actionRef.current) return;
    actionRef.current = true;
    setRefreshing(true);
    setError("");
    setNotice("");
    try {
      setResults(await refreshRoundOneResults(sessionId));
      setNotice("Results refreshed from persisted ballots. Confirmed winners remain unchanged.");
    } catch (cause: unknown) {
      setError(errorMessage(cause));
      if (isHttpConflict(cause)) {
        setNotice("The session or results changed during refresh. Current results were reloaded where available.");
        await loadResults(sessionId);
      }
    } finally {
      actionRef.current = false;
      setRefreshing(false);
    }
  }

  async function executeConfirm() {
    if (!confirmTarget || !sessionId || actionRef.current || confirmTarget.scope.status !== "READY") return;
    const { major, scope, candidate } = confirmTarget;
    actionRef.current = true;
    setConfirmTarget(null);
    const key = `${major.id}:${scope.category}`;
    setPendingScope(key);
    setError("");
    setNotice("");
    try {
      await confirmRoundOneWinner({
        sessionId,
        majorId: major.id,
        category: scope.category,
        contestantId: candidate.contestantId,
      });
      setNotice(`${scope.category} winner for ${major.name} confirmed.`);
      await loadResults(sessionId);
    } catch (cause: unknown) {
      if (isHttpConflict(cause)) {
        setNotice("The result changed or was already confirmed. Current results were reloaded.");
        await loadResults(sessionId);
      } else {
        setError(errorMessage(cause));
      }
    } finally {
      actionRef.current = false;
      setPendingScope("");
    }
  }

  const busy = refreshing || pendingScope !== "";

  return (
    <AdminLayout title="Results">
      <div className="cc-page-heading">
        <div>
          <p className="cc-eyebrow">Election control</p>
          <h1>Round 1 Results</h1>
          <p>Review major-scoped aggregate results, inspect tied races, and confirm unique positive leaders.</p>
        </div>
        <div className="cc-row-actions">
          <button
            className="cc-secondary"
            disabled={!sessionId || busy || resultsLoading}
            onClick={() => void handleRefresh()}
            type="button"
          >
            {refreshing ? "Refreshing…" : "Refresh results"}
          </button>
        </div>
      </div>

      <ResultsTabs />

      <section className="cc-content-card cc-results-filters" aria-label="Round 1 result filters">
        <label>
          Event
          <select
            disabled={busy || sessionsLoading}
            value={eventFilter}
            onChange={(event) => handleEventChange(event.currentTarget.value)}
          >
            <option value="">All events</option>
            {eventOptions.map((option) => (
              <option key={option.id} value={option.id}>{option.name}</option>
            ))}
          </select>
        </label>
        <label>
          Completed Round 1 session
          <select
            disabled={busy || sessionsLoading || visibleSessions.length === 0}
            value={sessionId}
            onChange={(event) => handleSessionChange(event.currentTarget.value)}
          >
            {visibleSessions.length === 0 ? (
              <option value="">No completed sessions</option>
            ) : (
              visibleSessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.eventName} — {session.name}
                </option>
              ))
            )}
          </select>
        </label>
        <label>
          Major
          <select
            disabled={resultsLoading || majorOptions.length === 0}
            value={majorFilter}
            onChange={(event) => setMajorFilter(event.currentTarget.value)}
          >
            <option value="">All majors</option>
            {majorOptions.map((major) => (
              <option key={major.id} value={major.id}>{major.name}</option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.currentTarget.value as "" | RoundOneResultCategory)}
          >
            <option value="">All categories</option>
            <option value="KING">King</option>
            <option value="QUEEN">Queen</option>
          </select>
        </label>
      </section>

      {error && (
        <div className="cc-content-card" style={{ marginBottom: 16 }}>
          <ErrorState>{error}</ErrorState>
          <div className="cc-results-actions" style={{ justifyContent: "center" }}>
            {sessionId ? (
              <button className="cc-secondary" onClick={() => void loadResults(sessionId)} type="button">
                Retry results
              </button>
            ) : (
              <button
                className="cc-secondary"
                onClick={() => {
                  setSessionsLoading(true);
                  setReloadSessions((value) => value + 1);
                }}
                type="button"
              >
                Retry session loading
              </button>
            )}
          </div>
        </div>
      )}

      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {sessionsLoading ? (
        <LoadingState>Loading completed Round 1 sessions…</LoadingState>
      ) : sessions.length === 0 ? (
        <section className="cc-content-card">
          <EmptyState>No completed Round 1 sessions are available to review.</EmptyState>
          <div className="cc-results-actions" style={{ justifyContent: "center" }}>
            <button
              className="cc-secondary"
              onClick={() => {
                setSessionsLoading(true);
                setReloadSessions((value) => value + 1);
              }}
              type="button"
            >
              Retry session loading
            </button>
            <Link className="cc-secondary" to="/admin/sessions">Manage sessions</Link>
          </div>
        </section>
      ) : (
        <>
          {selectedSession && (
            <div className="cc-results-meta">
              <span>Event: <strong>{selectedSession.eventName}</strong></span>
              <span>Session: <strong>{selectedSession.name}</strong></span>
              <StatusBadge status={selectedSession.status} />
              {selectedSession.completedAt && <span>Completed {formatResultDate(selectedSession.completedAt)}</span>}
            </div>
          )}

          {resultsLoading ? (
            <LoadingState>Loading Round 1 results…</LoadingState>
          ) : results.length === 0 ? (
            !error && (
              <section className="cc-content-card">
                <EmptyState>No calculated results are available for this session yet. Refresh results to calculate from persisted ballots.</EmptyState>
                <div className="cc-results-actions" style={{ justifyContent: "center" }}>
                  <button className="cc-secondary" disabled={busy} onClick={() => void handleRefresh()} type="button">
                    Refresh results
                  </button>
                  <button className="cc-secondary" onClick={() => void loadResults(sessionId)} type="button">
                    Retry results
                  </button>
                </div>
              </section>
            )
          ) : (
            <>
              <div className="cc-results-stats">
                <article className="cc-content-card cc-results-stat">
                  <h2>Result scopes</h2>
                  <strong>{summary.scopes}</strong>
                  <p>Majors × categories shown</p>
                </article>
                <article className="cc-content-card cc-results-stat">
                  <h2>Confirmed winners</h2>
                  <strong>{summary.confirmed}</strong>
                  <p>Immutable official decisions</p>
                </article>
                <article className="cc-content-card cc-results-stat">
                  <h2>Ready to confirm</h2>
                  <strong>{summary.ready}</strong>
                  <p>Unique positive leader calculated</p>
                </article>
                <article className="cc-content-card cc-results-stat">
                  <h2>Unresolved ties</h2>
                  <strong>{summary.tied}</strong>
                  <p>{summary.tied > 0 ? <Link to="/admin/tie-breaks">Resolve in Tie-breaks →</Link> : "No tied scopes in filter"}</p>
                </article>
              </div>

              {filteredResults.length === 0 ? (
                <section className="cc-content-card">
                  <EmptyState>No result scopes match the selected major and category filters.</EmptyState>
                </section>
              ) : (
                <div className="cc-results-stack">
                  {filteredResults.map(({ major, categories }) => (
                    <section className="cc-content-card" key={major.id} aria-labelledby={`major-${major.id}`}>
                      <div className="cc-results-major-header">
                        <h2 id={`major-${major.id}`}>{major.name}</h2>
                        <span className="cc-code">{categories.length} {categories.length === 1 ? "category" : "categories"}</span>
                      </div>
                      <div className={`cc-results-scope-grid${categories.length === 1 ? " is-single" : ""}`}>
                        {categories.map((scope) => {
                          const key = `${major.id}:${scope.category}`;
                          const ranked = rankByVotes(
                            scope.candidates,
                            (candidate) => candidate.voteCount,
                            (candidate) => candidate.bibNumber,
                          );
                          const tiedLeaders = scope.status === "TIED"
                            ? ranked.filter((entry) => entry.isTopTied).map((entry) => entry.item)
                            : [];
                          const winnerCandidate = scope.winner
                            ? scope.candidates.find((candidate) => candidate.contestantId === scope.winner?.contestantId)
                            : undefined;

                          return (
                            <section className="cc-results-scope" key={scope.category} aria-labelledby={`scope-${key}`}>
                              <div className="cc-results-scope-head">
                                <div className="cc-results-scope-title">
                                  <h3 id={`scope-${key}`}>{major.name}</h3>
                                  <CategoryBadge category={scope.category} />
                                </div>
                                <ResultStatusBadge status={scope.status} />
                              </div>

                              {scope.status === "TIED" && (
                                <p className="cc-results-note is-tied">
                                  <strong>Unresolved tie.</strong> Tied leaders:{" "}
                                  {tiedLeaders.map((candidate) => `Bib ${candidate.bibNumber} (${candidate.name})`).join(", ")}.
                                  Direct confirmation is unavailable. <Link to="/admin/tie-breaks">Open Tie-break Management</Link>.
                                </p>
                              )}
                              {scope.status === "NO_VOTES" && (
                                <p className="cc-results-note is-no_votes">
                                  No eligible positive-vote winner is recorded for this category. A winner cannot be assigned manually.
                                </p>
                              )}
                              {scope.status === "READY" && (
                                <p className="cc-results-note is-ready">
                                  Calculated result has a unique positive leader eligible for official confirmation.
                                </p>
                              )}
                              {scope.status === "CONFIRMED" && scope.winner && (
                                <div className="cc-results-confirmed" role="status">
                                  <strong>Confirmed winner (immutable)</strong>
                                  <span>
                                    {winnerCandidate
                                      ? `Bib ${winnerCandidate.bibNumber} — ${winnerCandidate.name}`
                                      : `Contestant ${scope.winner.contestantId}`}
                                  </span>
                                  <span>
                                    Method: {scope.winner.resolutionMethod.replaceAll("_", " ")} · Confirmed {formatResultDate(scope.winner.confirmedAt)}
                                  </span>
                                  <button
                                    className="cc-text-button"
                                    style={{ justifySelf: "start", padding: 0 }}
                                    onClick={() => setDetailScope({ major, scope })}
                                    type="button"
                                  >
                                    View confirmation record
                                  </button>
                                </div>
                              )}

                              {ranked.length === 0 ? (
                                <EmptyState>No eligible contestants are recorded for this category.</EmptyState>
                              ) : (
                                <DataTable label={`${major.name} ${scope.category} candidate rankings`}>
                                  <thead>
                                    <tr>
                                      <th scope="col">Rank</th>
                                      <th scope="col">Candidate</th>
                                      <th scope="col">Major</th>
                                      <th scope="col">Votes</th>
                                      <th scope="col">Status</th>
                                      {scope.status === "READY" && <th scope="col">Action</th>}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {ranked.map(({ item: candidate, rank, isTopTied, isTopLeader }) => {
                                      const isConfirmedWinner = scope.winner?.contestantId === candidate.contestantId;
                                      const rowClass = isConfirmedWinner
                                        ? "cc-results-row-winner"
                                        : isTopTied && scope.status === "TIED"
                                          ? "cc-results-row-tied"
                                          : undefined;
                                      return (
                                        <tr className={rowClass} key={candidate.contestantId}>
                                          <td>
                                            <span className={`cc-results-rank${rank === 1 ? " is-first" : ""}`}>
                                              {rank !== null ? `#${rank}` : "—"}
                                            </span>
                                          </td>
                                          <td>
                                            <div className="cc-results-candidate">
                                              <strong>{candidate.name}</strong>
                                              <small>Bib {candidate.bibNumber}</small>
                                            </div>
                                          </td>
                                          <td>{major.name}</td>
                                          <td><strong>{candidate.voteCount.toLocaleString()}</strong></td>
                                          <td>
                                            {isConfirmedWinner ? (
                                              <ResultStatusBadge status="CONFIRMED" label="Winner" />
                                            ) : scope.status === "TIED" && isTopTied ? (
                                              <ResultStatusBadge status="TIED" label="Tied" />
                                            ) : scope.status === "READY" && isTopLeader ? (
                                              <ResultStatusBadge status="READY" label="Leader" />
                                            ) : (
                                              <span style={{ color: "var(--muted)", fontSize: 12 }}>Calculated</span>
                                            )}
                                          </td>
                                          {scope.status === "READY" && (
                                            <td>
                                              {isTopLeader && (
                                                <button
                                                  className="cc-primary"
                                                  style={{ minHeight: 34, padding: "6px 12px", fontSize: 12 }}
                                                  disabled={busy || resultsLoading}
                                                  onClick={() => setConfirmTarget({ major, scope, candidate })}
                                                  type="button"
                                                >
                                                  Confirm winner
                                                </button>
                                              )}
                                            </td>
                                          )}
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </DataTable>
                              )}
                              <p style={{ margin: "10px 0 0", color: "var(--muted)", fontSize: 11 }}>
                                Snapshot updated {formatResultDate(scope.updatedAt)} · Equal vote counts share the same rank.
                              </p>
                            </section>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}

      {confirmTarget && (
        <ConfirmDialog
          title={`Confirm ${confirmTarget.scope.category === "KING" ? "King" : "Queen"} winner`}
          onCancel={() => setConfirmTarget(null)}
          onConfirm={() => void executeConfirm()}
        >
          Confirm <strong>{confirmTarget.candidate.name}</strong> (Bib {confirmTarget.candidate.bibNumber}) as the
          official {confirmTarget.scope.category === "KING" ? "King" : "Queen"} winner for{" "}
          <strong>{confirmTarget.major.name}</strong> with {confirmTarget.candidate.voteCount.toLocaleString()} votes?
          This decision is immutable once confirmed.
        </ConfirmDialog>
      )}

      {detailScope && detailScope.scope.winner && (
        <FormDrawer title="Confirmation record" onClose={() => setDetailScope(null)}>
          <dl className="cc-detail-list">
            <dt>Event</dt>
            <dd>{selectedSession?.eventName ?? "—"}</dd>
            <dt>Session</dt>
            <dd>{selectedSession?.name ?? "—"}</dd>
            <dt>Major</dt>
            <dd>{detailScope.major.name}</dd>
            <dt>Category</dt>
            <dd><CategoryBadge category={detailScope.scope.category} /></dd>
            <dt>Resolution</dt>
            <dd>{detailScope.scope.winner.resolutionMethod.replaceAll("_", " ")}</dd>
            <dt>Record ID</dt>
            <dd>{detailScope.scope.winner.id}</dd>
            <dt>Contestant ID</dt>
            <dd>{detailScope.scope.winner.contestantId}</dd>
            <dt>Confirmed by</dt>
            <dd>{detailScope.scope.winner.confirmedBy}</dd>
            <dt>Confirmed at</dt>
            <dd>{formatResultDate(detailScope.scope.winner.confirmedAt)}</dd>
          </dl>
        </FormDrawer>
      )}
    </AdminLayout>
  );
}
