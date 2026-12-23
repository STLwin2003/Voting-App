import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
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
  confirmRoundTwoWinner,
  getRoundTwoResults,
  refreshRoundTwoResults,
} from "../services/round-two-results";
import type { RoundTwoResults, RoundTwoResultScope } from "../types/round-two-results";
import { roundTwoRunoffApi } from "../services/round-two-runoff";
import type { RunoffChain } from "../services/round-two-runoff";

const message = (error: unknown) =>
  error instanceof Error ? error.message : "The request could not be completed";

type PendingConfirm =
  | { kind: "direct"; scope: RoundTwoResultScope; contestantId: string; name: string; bib: string; voteCount: number }
  | { kind: "runoff"; chain: RunoffChain };

function asLifecycleStatus(value: string) {
  const allowed = ["DRAFT", "READY", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"] as const;
  return allowed.includes(value as (typeof allowed)[number])
    ? (value as (typeof allowed)[number])
    : null;
}

export function RoundTwoResultsPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <RoundTwoResultsContent />;
}

function RoundTwoResultsContent() {
  const [sessions, setSessions] = useState<VotingSession[]>([]);
  const [eventFilter, setEventFilter] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"" | "KING" | "QUEEN">("");
  const [results, setResults] = useState<RoundTwoResults>();
  const [chains, setChains] = useState<RunoffChain[]>([]);
  const [runoffError, setRunoffError] = useState("");
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loadingResults, setLoadingResults] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [runoffName, setRunoffName] = useState("Round 2 Runoff");
  const [duration, setDuration] = useState("300");
  const [confirmAction, setConfirmAction] = useState<PendingConfirm | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const lock = useRef(false);
  const chainsRequestRef = useRef(0);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const first = await listSessions({
          page: 1,
          pageSize: 100,
          search: "",
          type: "ROUND_2",
          status: "COMPLETED",
        });
        const all = [...first.sessions];
        for (let page = 2; page <= first.pagination.totalPages; page += 1) {
          all.push(
            ...(
              await listSessions({
                page,
                pageSize: 100,
                search: "",
                type: "ROUND_2",
                status: "COMPLETED",
              })
            ).sessions,
          );
        }
        const completed = all.filter((item) => item.type === "ROUND_2" && item.status === "COMPLETED");
        if (active) {
          setSessions(completed);
          setSessionId((old) => (completed.some((item) => item.id === old) ? old : completed[0]?.id ?? ""));
          setError("");
        }
      } catch (reason) {
        if (active) setError(message(reason));
      } finally {
        if (active) setLoadingSessions(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const loadChains = useCallback(async (targetSessionId: string) => {
    const requestId = chainsRequestRef.current + 1;
    chainsRequestRef.current = requestId;
    if (!targetSessionId) {
      setChains([]);
      setRunoffError("");
      return;
    }
    try {
      const all = await roundTwoRunoffApi.chains();
      const relevant = all.filter((chain) => chain.sourceSessionId === targetSessionId);
      const details = await Promise.all(
        relevant
          .filter((chain) => chain.chainId)
          .map((chain) => roundTwoRunoffApi.chain(chain.chainId!)),
      );
      if (chainsRequestRef.current !== requestId) return;
      setChains(relevant.map((chain) => details.find((detail) => detail.chainId === chain.chainId) ?? chain));
      setRunoffError("");
    } catch (reason) {
      if (chainsRequestRef.current !== requestId) return;
      // Keep Round 2 results visible even if runoff queries are unavailable
      setChains([]);
      setRunoffError(message(reason));
    }
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setLoadingResults(true);
      setError("");
      try {
        const result = await getRoundTwoResults(sessionId);
        if (active) setResults(result);
      } catch (reason: unknown) {
        if (active) {
          setError(message(reason));
          setResults(undefined);
        }
      } finally {
        if (active) setLoadingResults(false);
      }
      if (active) await loadChains(sessionId);
    });
    return () => {
      active = false;
    };
  }, [sessionId, loadChains, reloadKey]);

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

  const filteredScopes = useMemo(
    () => (results?.results ?? []).filter((scope) => !categoryFilter || scope.category === categoryFilter),
    [results, categoryFilter],
  );

  const summary = useMemo(() => {
    const scopes = filteredScopes.length;
    const confirmed = filteredScopes.filter((s) => s.status === "CONFIRMED").length;
    const tied = filteredScopes.filter((s) => s.status === "TIED").length;
    const runoffCount = chains.filter((c) => !categoryFilter || c.category === categoryFilter).reduce((acc, c) => acc + c.rounds.length, 0);
    return { scopes, confirmed, tied, runoffCount };
  }, [filteredScopes, chains, categoryFilter]);

  function handleEventChange(nextEventId: string) {
    setEventFilter(nextEventId);
    setNotice("");
    const matching = nextEventId ? sessions.filter((s) => s.eventId === nextEventId) : sessions;
    const nextSessionId = matching.some((s) => s.id === sessionId) ? sessionId : matching[0]?.id ?? "";
    if (nextSessionId !== sessionId) {
      chainsRequestRef.current += 1;
      setConfirmAction(null);
      setRunoffError("");
      setResults(undefined);
      setChains([]);
      setSessionId(nextSessionId);
    }
  }

  async function refreshResults() {
    if (!sessionId || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setResults(await refreshRoundTwoResults(sessionId));
      setNotice("Round 2 results refreshed from persisted ballots.");
      await loadChains(sessionId);
    } catch (reason) {
      setError(message(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function executeConfirm() {
    if (!confirmAction || lock.current) return;
    const action = confirmAction;
    setConfirmAction(null);
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (action.kind === "direct") {
        await confirmRoundTwoWinner({
          sessionId,
          category: action.scope.category,
          contestantId: action.contestantId,
        });
        setNotice(`${action.scope.category} winner confirmed.`);
        setResults(await getRoundTwoResults(sessionId));
      } else if (action.chain.chainId) {
        await roundTwoRunoffApi.confirm(action.chain.chainId);
        setNotice(`${action.chain.category} runoff winner confirmed.`);
        setResults(await getRoundTwoResults(sessionId));
        await loadChains(sessionId);
      }
    } catch (reason) {
      setError(message(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function createRunoff(scope: RoundTwoResultScope, chain?: RunoffChain) {
    if (!sessionId || lock.current) return;
    const secs = Number(duration);
    if (!runoffName.trim() || !Number.isInteger(secs) || secs < 1 || secs > 43_200) {
      setError("Enter a runoff session name and duration from 1 to 43,200 seconds.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (chain?.chainId) {
        await roundTwoRunoffApi.createNext(chain.chainId, { name: runoffName.trim(), durationSeconds: secs });
      } else {
        await roundTwoRunoffApi.createInitial({
          sourceSessionId: sessionId,
          category: scope.category,
          name: runoffName.trim(),
          durationSeconds: secs,
        });
      }
      setNotice(`${scope.category} runoff draft created. Prepare and start it from Session Management.`);
      await loadChains(sessionId);
    } catch (reason) {
      setError(message(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function refreshRunoff(round: RunoffChain["rounds"][number]) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await roundTwoRunoffApi.refresh(round.sessionId);
      setNotice(`Runoff ${round.sequence} results refreshed.`);
      await loadChains(sessionId);
    } catch (reason) {
      setError(message(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <AdminLayout title="Round 2 Results">
      <div className="cc-page-heading">
        <div>
          <p className="cc-eyebrow">Final election results</p>
          <h1>Round 2 Results &amp; Runoff</h1>
          <p>Review preserved finalist snapshots, confirm category winners, and inspect runoff chains.</p>
        </div>
        <button
          className="cc-secondary"
          disabled={!sessionId || busy || loadingResults}
          onClick={() => void refreshResults()}
          type="button"
        >
          {busy ? "Working…" : "Refresh results"}
        </button>
      </div>

      <ResultsTabs />

      <div className="cc-results-note is-warning" role="note">
        <strong>Database verification note:</strong> Round 2 Runoff database migration{" "}
        <code>0009_regular_gladiator.sql</code> has an unresolved foreign-key/unique-constraint mismatch on{" "}
        <code>round_two_runoff_participation</code>. Runoff workflows are displayed against existing API contracts and
        are not verified against a complete PostgreSQL schema.
      </div>

      <section className="cc-content-card cc-results-filters is-three" aria-label="Round 2 result filters">
        <label>
          Event
          <select
            disabled={busy || loadingSessions}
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
          Completed Round 2 session
          <select
            disabled={busy || loadingSessions || visibleSessions.length === 0}
            value={sessionId}
            onChange={(event) => {
              chainsRequestRef.current += 1;
              setConfirmAction(null);
              setRunoffError("");
              setResults(undefined);
              setChains([]);
              setNotice("");
              setSessionId(event.currentTarget.value);
            }}
          >
            {visibleSessions.length === 0 ? (
              <option value="">No completed sessions</option>
            ) : (
              visibleSessions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.eventName} — {item.name}
                </option>
              ))
            )}
          </select>
        </label>
        <label>
          Category
          <select
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.currentTarget.value as "" | "KING" | "QUEEN")}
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
            <button className="cc-secondary" onClick={() => setReloadKey((k) => k + 1)} type="button">
              Retry
            </button>
          </div>
        </div>
      )}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {loadingSessions ? (
        <LoadingState>Loading completed Round 2 sessions…</LoadingState>
      ) : sessions.length === 0 ? (
        <section className="cc-content-card">
          <EmptyState>No completed Round 2 sessions are available.</EmptyState>
          <div className="cc-results-actions" style={{ justifyContent: "center" }}>
            <Link className="cc-secondary" to="/admin/sessions">Manage sessions</Link>
          </div>
        </section>
      ) : (
        <>
          {(results?.session ?? selectedSession) && (
            <div className="cc-results-meta">
              <span>Event: <strong>{results?.session.eventName ?? selectedSession?.eventName}</strong></span>
              <span>Session: <strong>{results?.session.name ?? selectedSession?.name}</strong></span>
              <StatusBadge status={asLifecycleStatus(results?.session.status ?? selectedSession?.status ?? "COMPLETED") ?? "COMPLETED"} />
              <span>
                Source Round 1:{" "}
                <strong>
                  {selectedSession?.sourceRoundOneSessionName ?? results?.session.sourceId ?? selectedSession?.sourceRoundOneSessionId ?? "—"}
                </strong>
              </span>
              <span>Completed {formatResultDate(results?.session.completedAt ?? selectedSession?.completedAt)}</span>
            </div>
          )}

          {loadingResults ? (
            <LoadingState>Loading Round 2 results…</LoadingState>
          ) : !results ? (
            !error && (
              <section className="cc-content-card">
                <EmptyState>No Round 2 results loaded yet. Select a session or refresh results.</EmptyState>
              </section>
            )
          ) : (
            <>
              <div className="cc-results-stats">
                <article className="cc-content-card cc-results-stat">
                  <h2>Categories shown</h2>
                  <strong>{summary.scopes}</strong>
                  <p>Finalist snapshot scopes</p>
                </article>
                <article className="cc-content-card cc-results-stat">
                  <h2>Confirmed winners</h2>
                  <strong>{summary.confirmed}</strong>
                  <p>Final official results</p>
                </article>
                <article className="cc-content-card cc-results-stat">
                  <h2>Unresolved ties</h2>
                  <strong>{summary.tied}</strong>
                  <p>Requiring runoff resolution</p>
                </article>
                <article className="cc-content-card cc-results-stat">
                  <h2>Runoff sessions</h2>
                  <strong>{runoffError ? "—" : summary.runoffCount}</strong>
                  <p>{runoffError ? "Runoff API unavailable" : "Linked runoff rounds"}</p>
                </article>
              </div>

              {runoffError && (
                <div className="cc-results-note is-warning" role="alert">
                  <strong>Runoff chains could not be loaded:</strong> {runoffError}. Round 2 finalist snapshot results
                  remain displayed below.
                </div>
              )}

              <div className="cc-results-stack">
                {filteredScopes.map((scope) => {
                  const total = scope.candidates.reduce((sum, candidate) => sum + candidate.voteCount, 0);
                  const ranked = rankByVotes(
                    scope.candidates,
                    (candidate) => candidate.voteCount,
                    (candidate) => candidate.bibNumber,
                  );
                  const uniqueLeader = scope.status === "READY"
                    ? ranked.find((entry) => entry.isTopLeader)?.item
                    : undefined;
                  const confirmedCandidate = scope.confirmedContestantId
                    ? scope.candidates.find((candidate) => candidate.contestantId === scope.confirmedContestantId)
                    : undefined;
                  const chain = chains.find(
                    (item) => item.sourceSessionId === sessionId && item.category === scope.category,
                  );

                  return (
                    <section className="cc-content-card" key={scope.category} aria-labelledby={`r2-${scope.category}`}>
                      <div className="cc-results-scope-head">
                        <div className="cc-results-scope-title">
                          <h2 id={`r2-${scope.category}`} style={{ margin: 0, font: "600 22px Georgia, serif" }}>
                            {scope.category === "KING" ? "King Finalists" : "Queen Finalists"}
                          </h2>
                          <CategoryBadge category={scope.category} />
                        </div>
                        <ResultStatusBadge status={scope.status} />
                      </div>

                      {scope.status === "PENDING" && (
                        <p className="cc-results-note">
                          Results are provisional until calculated. Click <strong>Refresh results</strong> to tally
                          persisted Round 2 ballots.
                        </p>
                      )}
                      {scope.status === "TIED" && (
                        <p className="cc-results-note is-tied">
                          <strong>Unresolved tie.</strong> Highest vote counts are tied. Only the tied finalists below
                          are eligible for a runoff chain.
                        </p>
                      )}
                      {scope.status === "NO_VOTES" && (
                        <p className="cc-results-note is-no_votes">
                          No valid votes were recorded for this category. No winner or runoff is available.
                        </p>
                      )}
                      {scope.status === "READY" && uniqueLeader && (
                        <div className="cc-results-note is-ready">
                          <strong>Unique positive leader:</strong> {uniqueLeader.name} (Bib {uniqueLeader.bibNumber},{" "}
                          {uniqueLeader.majorName}) with {uniqueLeader.voteCount.toLocaleString()} votes.
                          <div className="cc-results-actions">
                            <button
                              className="cc-primary"
                              disabled={busy}
                              onClick={() =>
                                setConfirmAction({
                                  kind: "direct",
                                  scope,
                                  contestantId: uniqueLeader.contestantId,
                                  name: uniqueLeader.name,
                                  bib: uniqueLeader.bibNumber,
                                  voteCount: uniqueLeader.voteCount,
                                })
                              }
                              type="button"
                            >
                              Confirm {scope.category === "KING" ? "King" : "Queen"} winner
                            </button>
                          </div>
                        </div>
                      )}
                      {scope.status === "CONFIRMED" && (
                        <div className="cc-results-confirmed" role="status">
                          <strong>Official confirmed winner</strong>
                          <span>
                            {confirmedCandidate
                              ? `${confirmedCandidate.name} · Bib ${confirmedCandidate.bibNumber} · ${confirmedCandidate.majorName}`
                              : `Contestant ${scope.confirmedContestantId ?? "—"}`}
                          </span>
                          <span>
                            Confirmed by {chain?.confirmedByName ?? scope.confirmedBy ?? "—"} ·{" "}
                            {formatResultDate(chain?.confirmedAt ?? scope.confirmedAt)}
                          </span>
                        </div>
                      )}

                      {ranked.length === 0 ? (
                        <EmptyState>No finalist snapshots are recorded for this category.</EmptyState>
                      ) : (
                        <DataTable label={`Round 2 ${scope.category} finalist results`}>
                          <thead>
                            <tr>
                              <th scope="col">Rank</th>
                              <th scope="col">Finalist (snapshot)</th>
                              <th scope="col">Major snapshot</th>
                              <th scope="col">Category</th>
                              <th scope="col">Votes</th>
                              <th scope="col">Share</th>
                              <th scope="col">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {ranked.map(({ item: candidate, rank, isTopTied, isTopLeader }) => {
                              const isWinner = scope.confirmedContestantId === candidate.contestantId;
                              const rowClass = isWinner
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
                                      <small>Bib {candidate.bibNumber} · Source R1 {candidate.sourceRoundOneSessionId.slice(0, 8)}…</small>
                                    </div>
                                  </td>
                                  <td>{candidate.majorName}</td>
                                  <td><CategoryBadge category={scope.category} /></td>
                                  <td><strong>{candidate.voteCount.toLocaleString()}</strong></td>
                                  <td>{total > 0 ? `${((candidate.voteCount / total) * 100).toFixed(1)}%` : "—"}</td>
                                  <td>
                                    {isWinner ? (
                                      <ResultStatusBadge status="CONFIRMED" label="Winner" />
                                    ) : scope.status === "TIED" && isTopTied ? (
                                      <ResultStatusBadge status="TIED" label="Tied · Runoff eligible" />
                                    ) : scope.status === "READY" && isTopLeader ? (
                                      <ResultStatusBadge status="READY" label="Leader" />
                                    ) : scope.status === "PENDING" ? (
                                      <ResultStatusBadge status="PROVISIONAL" label="Provisional" />
                                    ) : (
                                      <span style={{ color: "var(--muted)", fontSize: 12 }}>Snapshot</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </DataTable>
                      )}

                      {scope.status === "TIED" && !chain && !runoffError && (
                        <RunoffCreation
                          busy={busy}
                          duration={duration}
                          name={runoffName}
                          onCreate={() => void createRunoff(scope)}
                          setDuration={setDuration}
                          setName={setRunoffName}
                        />
                      )}

                      {chain && (
                        <section className="cc-runoff-history" aria-label={`${scope.category} runoff chain`}>
                          <div className="cc-results-scope-head" style={{ marginBottom: 0 }}>
                            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 650 }}>
                              {scope.category === "KING" ? "King" : "Queen"} Runoff Chain
                            </h3>
                            <div className="cc-chain-badges">
                              {chain.chainId && <span className="cc-code">Chain {chain.chainId.slice(0, 8)}…</span>}
                              <ResultStatusBadge status={chain.confirmedAt ? "CONFIRMED" : chain.resultStatus} />
                            </div>
                          </div>
                          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13 }}>
                            Source session: <strong>{chain.sourceName}</strong> ({chain.eventName})
                            {chain.confirmedAt && ` · Confirmed ${formatResultDate(chain.confirmedAt)}`}
                          </p>
                          <div className="cc-chain-rounds">
                            {chain.rounds.map((round) => {
                              const roundRanked = rankByVotes(
                                round.candidates ?? [],
                                (candidate) => candidate.voteCount,
                                (candidate) => candidate.bibNumber,
                              );
                              const lifecycle = asLifecycleStatus(round.lifecycle);
                              const isLatest = round.sequence === chain.rounds.length;
                              return (
                                <article className="cc-chain-card" key={round.sessionId}>
                                  <div className="cc-chain-card-head">
                                    <h4>Runoff {round.sequence}: {round.name}</h4>
                                    <div className="cc-chain-badges">
                                      {lifecycle ? <StatusBadge status={lifecycle} /> : <span className="cc-code">{round.lifecycle}</span>}
                                      <ResultStatusBadge status={round.status ?? "PENDING"} />
                                    </div>
                                  </div>
                                  {roundRanked.length > 0 ? (
                                    <DataTable label={`Runoff ${round.sequence} finalists`}>
                                      <thead>
                                        <tr>
                                          <th scope="col">Rank</th>
                                          <th scope="col">Finalist (snapshot)</th>
                                          <th scope="col">Major snapshot</th>
                                          <th scope="col">Votes</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {roundRanked.map(({ item: candidate, rank, isTopTied }) => (
                                          <tr
                                            className={
                                              round.winnerContestantId === candidate.contestantId
                                                ? "cc-results-row-winner"
                                                : isTopTied && round.status === "TIED"
                                                  ? "cc-results-row-tied"
                                                  : undefined
                                            }
                                            key={candidate.contestantId}
                                          >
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
                                            <td>{candidate.majorName}</td>
                                            <td>{candidate.voteCount !== null ? candidate.voteCount.toLocaleString() : "—"}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </DataTable>
                                  ) : (
                                    <p style={{ margin: "6px 0", color: "var(--muted)", fontSize: 13 }}>
                                      Finalists will be snapshotted when the runoff session starts.
                                    </p>
                                  )}
                                  <div className="cc-results-actions">
                                    <Link className="cc-secondary" to="/admin/sessions">
                                      Manage session lifecycle
                                    </Link>
                                    {round.lifecycle === "COMPLETED" && !round.status && (
                                      <button
                                        className="cc-secondary"
                                        disabled={busy}
                                        onClick={() => void refreshRunoff(round)}
                                        type="button"
                                      >
                                        Refresh runoff results
                                      </button>
                                    )}
                                    {isLatest && round.status === "READY" && !chain.confirmedAt && (
                                      <button
                                        className="cc-primary"
                                        disabled={busy}
                                        onClick={() => setConfirmAction({ kind: "runoff", chain })}
                                        type="button"
                                      >
                                        Confirm final {scope.category === "KING" ? "King" : "Queen"} runoff winner
                                      </button>
                                    )}
                                  </div>
                                  {isLatest && round.status === "TIED" && round.lifecycle === "COMPLETED" && !chain.confirmedAt && (
                                    <RunoffCreation
                                      busy={busy}
                                      duration={duration}
                                      name={runoffName}
                                      onCreate={() => void createRunoff(scope, chain)}
                                      setDuration={setDuration}
                                      setName={setRunoffName}
                                    />
                                  )}
                                  {round.status === "NO_VOTES" && (
                                    <p className="cc-results-note is-no_votes" role="status">
                                      No votes were recorded in this runoff. The chain remains unresolved and no
                                      continuation is available.
                                    </p>
                                  )}
                                </article>
                              );
                            })}
                          </div>
                        </section>
                      )}
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.kind === "direct"
              ? `Confirm ${confirmAction.scope.category === "KING" ? "King" : "Queen"} winner`
              : `Confirm final ${confirmAction.chain.category === "KING" ? "King" : "Queen"} runoff winner`
          }
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => void executeConfirm()}
        >
          {confirmAction.kind === "direct" ? (
            <>
              Officially confirm <strong>{confirmAction.name}</strong> (Bib {confirmAction.bib}) as the Round 2{" "}
              {confirmAction.scope.category === "KING" ? "King" : "Queen"} winner with{" "}
              {confirmAction.voteCount.toLocaleString()} votes? This decision is final.
            </>
          ) : (
            <>
              Confirm the unique {confirmAction.chain.category === "KING" ? "King" : "Queen"} runoff winner as the
              final Round 2 winner? This decision is final.
            </>
          )}
        </ConfirmDialog>
      )}
    </AdminLayout>
  );
}

function RunoffCreation(props: {
  name: string;
  duration: string;
  busy: boolean;
  setName: (value: string) => void;
  setDuration: (value: string) => void;
  onCreate: () => void;
}) {
  return (
    <div className="cc-inline-form">
      <label>
        Runoff session name
        <input
          maxLength={255}
          onChange={(event) => props.setName(event.currentTarget.value)}
          value={props.name}
        />
      </label>
      <label>
        Duration (seconds)
        <input
          max={43_200}
          min={1}
          onChange={(event) => props.setDuration(event.currentTarget.value)}
          type="number"
          value={props.duration}
        />
      </label>
      <button className="cc-primary" disabled={props.busy} onClick={props.onCreate} type="button">
        Create Runoff
      </button>
    </div>
  );
}
