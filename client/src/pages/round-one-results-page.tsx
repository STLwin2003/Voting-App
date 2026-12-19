import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { listSessions } from "../services/sessions";
import type { VotingSession } from "../types/sessions";
import {
  confirmRoundOneWinner,
  getRoundOneResults,
  isHttpConflict,
  refreshRoundOneResults,
} from "../services/round-one-results";
import type { RoundOneMajorResults, RoundOneResultScope } from "../types/round-one-results";

const sessionPageSize = 100;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

async function listCompletedRoundOneSessions(): Promise<VotingSession[]> {
  const first = await listSessions({ page: 1, pageSize: sessionPageSize, search: "", type: "ROUND_1", status: "COMPLETED" });
  const sessions = [...first.sessions];
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const result = await listSessions({ page, pageSize: sessionPageSize, search: "", type: "ROUND_1", status: "COMPLETED" });
    sessions.push(...result.sessions);
  }
  return sessions.filter((session) => session.type === "ROUND_1" && session.status === "COMPLETED");
}

export function RoundOneResultsPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <RoundOneResultsContent />;
}

function RoundOneResultsContent() {
  const [sessions, setSessions] = useState<VotingSession[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [results, setResults] = useState<RoundOneMajorResults[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingScope, setPendingScope] = useState("");
  const actionRef = useRef(false);
  const resultsRequestRef = useRef(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadSessions, setReloadSessions] = useState(0);

  useEffect(() => {
    let current = true;
    void listCompletedRoundOneSessions().then((items) => {
      if (!current) return;
      setSessions(items);
      setSessionId((selected) => items.some((item) => item.id === selected) ? selected : items[0]?.id ?? "");
      setError("");
    }).catch((cause: unknown) => {
      if (current) setError(errorMessage(cause));
    }).finally(() => {
      if (current) setSessionsLoading(false);
    });
    return () => { current = false; };
  }, [reloadSessions]);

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

  async function handleRefresh() {
    if (!sessionId || actionRef.current) return;
    actionRef.current = true;
    setRefreshing(true);
    setError("");
    setNotice("");
    try {
      setResults(await refreshRoundOneResults(sessionId));
      setNotice("Results refreshed. Confirmed winners remain unchanged.");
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

  async function handleConfirm(major: RoundOneMajorResults["major"], scope: RoundOneResultScope, candidate: RoundOneResultScope["candidates"][number]) {
    if (!sessionId || actionRef.current || scope.status !== "READY") return;
    actionRef.current = true;
    const accepted = window.confirm(
      `Confirm ${scope.category} winner for ${major.name}?\n\nBib ${candidate.bibNumber} — ${candidate.name}`,
    );
    if (!accepted) {
      actionRef.current = false;
      return;
    }
    const key = `${major.id}:${scope.category}`;
    setPendingScope(key);
    setError("");
    setNotice("");
    try {
      await confirmRoundOneWinner({ sessionId, majorId: major.id, category: scope.category, contestantId: candidate.contestantId });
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

  return (
    <main className="admin-page">
      <header className="admin-topbar">
        <Link className="admin-brand" to="/"><span className="brand-mark" aria-hidden="true">C</span>Campus Crown</Link>
        <nav className="admin-nav" aria-label="Administration">
          <Link to="/admin/majors">Majors</Link>
          <Link to="/admin/contestants">Contestants</Link>
          <Link to="/admin/sessions">Sessions</Link>
          <Link aria-current="page" to="/admin/results">Results</Link>
          <Link to="/admin/tie-breaks">Tie-breaks</Link>
        </nav>
      </header>

      <section className="admin-content" aria-labelledby="results-heading">
        <Link className="admin-back" to="/">← Back to home</Link>
        <p className="auth-kicker">ELECTION CONTROL</p>
        <div className="admin-heading-row">
          <div>
            <h1 id="results-heading">Round 1 results</h1>
            <p className="admin-description">Review aggregate results and confirm unique positive leaders.</p>
          </div>
          <button className="admin-secondary-button" disabled={!sessionId || refreshing || resultsLoading || pendingScope !== ""} onClick={() => void handleRefresh()} type="button">
            {refreshing ? "Refreshing…" : "Refresh results"}
          </button>
        </div>

        {error && <p className="auth-message error-text" role="alert">{error}</p>}
        {error && sessionId && !sessionsLoading && !resultsLoading && <button className="admin-secondary-button" onClick={() => void loadResults(sessionId)} type="button">Retry results</button>}
        {notice && <p className="auth-message success-text" role="status">{notice}</p>}

        <section className="admin-panel" aria-labelledby="session-select-heading">
          <h2 id="session-select-heading">Completed Round 1 session</h2>
          {sessionsLoading ? <p className="admin-state" role="status">Loading completed sessions…</p> : sessions.length === 0 ? (
            <div className="admin-state">
              <p>No completed Round 1 sessions are available to review.</p>
              <button className="admin-secondary-button" onClick={() => { setSessionsLoading(true); setReloadSessions((value) => value + 1); }} type="button">Retry session loading</button>
            </div>
          ) : (
            <label className="results-session-select">
              Select a session
              <select disabled={refreshing || pendingScope !== ""} value={sessionId} onChange={(event) => { resultsRequestRef.current += 1; setSessionId(event.currentTarget.value); setNotice(""); setResults([]); }}>
                {sessions.map((session) => <option key={session.id} value={session.id}>{session.eventName} — {session.name}</option>)}
              </select>
            </label>
          )}
        </section>

        {sessionId && <section aria-label="Round 1 aggregate results">
          {resultsLoading ? <p className="admin-state" role="status">Loading results…</p> : results.length === 0 ? (
            !error && <div className="admin-panel"><p className="admin-state">No results are available. Try reloading or refreshing the result snapshot.</p><button className="admin-secondary-button" onClick={() => void loadResults(sessionId)} type="button">Retry results</button></div>
          ) : results.map(({ major, categories }) => (
            <section className="admin-panel results-major" key={major.id} aria-labelledby={`major-${major.id}`}>
              <h2 id={`major-${major.id}`}>{major.name}</h2>
              <div className="results-category-grid">
                {categories.map((scope) => {
                  const key = `${major.id}:${scope.category}`;
                  const maxVotes = Math.max(0, ...scope.candidates.map((candidate) => candidate.voteCount));
                  const tiedCandidates = scope.status === "TIED" ? scope.candidates.filter((candidate) => candidate.voteCount === maxVotes && maxVotes > 0) : [];
                  const winnerCandidate = scope.winner ? scope.candidates.find((candidate) => candidate.contestantId === scope.winner?.contestantId) : undefined;
                  return (
                    <section className="results-category" key={scope.category} aria-labelledby={`scope-${key}`}>
                      <div className="results-category-heading">
                        <h3 id={`scope-${key}`}>{scope.category}</h3>
                        <span className={`results-status is-${scope.status.toLowerCase()}`}>{scope.status.replaceAll("_", " ")}</span>
                      </div>
                      {scope.status === "TIED" && <p className="results-explanation">Tied leaders: {tiedCandidates.map((candidate) => `Bib ${candidate.bibNumber} — ${candidate.name}`).join("; ")}. Confirmation is unavailable.</p>}
                      {scope.status === "NO_VOTES" && <p className="results-explanation">There is no eligible positive-vote winner for this category. A new Round 1 session is required; a winner cannot be assigned manually.</p>}
                      {scope.status === "READY" && <p className="results-explanation">The unique positive leader may be confirmed as the direct winner.</p>}
                      {scope.status === "CONFIRMED" && <div className="results-confirmed" role="status">
                        <strong>Immutable confirmed winner</strong>
                        <span>{winnerCandidate ? `Bib ${winnerCandidate.bibNumber} — ${winnerCandidate.name}` : `Contestant ${scope.winner?.contestantId}`}</span>
                        <span>Method: {scope.winner?.resolutionMethod.replaceAll("_", " ")}</span>
                        <span>Confirmed {scope.winner ? formatDate(scope.winner.confirmedAt) : ""}</span>
                        <span>Confirmation record: {scope.winner?.id}</span>
                        <span>Confirmed by account: {scope.winner?.confirmedBy}</span>
                      </div>}
                      {scope.candidates.length === 0 ? <p className="admin-state">No eligible contestants are recorded for this category.</p> : (
                        <div className="major-table-wrap">
                          <table className="major-table results-table">
                            <caption className="visually-hidden">{major.name} {scope.category} candidates and aggregate vote counts</caption>
                            <thead><tr><th scope="col">Bib Number</th><th scope="col">Name</th><th scope="col">Votes</th>{scope.status === "READY" && <th scope="col">Action</th>}</tr></thead>
                            <tbody>{scope.candidates.map((candidate) => {
                              const isLeader = scope.status === "READY" && candidate.voteCount === maxVotes && maxVotes > 0;
                              return <tr key={candidate.contestantId}>
                                <td>{candidate.bibNumber}</td><td>{candidate.name}</td><td>{candidate.voteCount}</td>
                                {scope.status === "READY" && <td>{isLeader && <button className="admin-link-button" disabled={pendingScope !== "" || refreshing || resultsLoading} onClick={() => void handleConfirm(major, scope, candidate)} type="button">Confirm winner</button>}</td>}
                              </tr>;
                            })}</tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </section>
          ))}
        </section>}
      </section>
    </main>
  );
}
