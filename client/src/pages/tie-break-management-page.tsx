import { useEffect, useMemo, useRef, useState } from "react";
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
import { runSessionAction } from "../services/sessions";
import { tieBreakApi } from "../services/tie-break";
import type { TieBreakChain, TieBreakScope } from "../services/tie-break";

function asLifecycleStatus(value: string) {
  const allowed = ["DRAFT", "READY", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"] as const;
  return allowed.includes(value as (typeof allowed)[number])
    ? (value as (typeof allowed)[number])
    : null;
}

type PendingDialog =
  | { kind: "create" }
  | { kind: "confirm"; contestantId: string; label: string };

export function TieBreakManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.status !== "ACTIVE" || (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN")) {
    return <Navigate replace to="/" />;
  }
  return <TieBreakManagementContent />;
}

function TieBreakManagementContent() {
  const [scopes, setScopes] = useState<TieBreakScope[]>([]);
  const [scopeId, setScopeId] = useState("");
  const [eventFilter, setEventFilter] = useState("");
  const [majorFilter, setMajorFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"" | "KING" | "QUEEN">("");
  const [stateFilter, setStateFilter] = useState<"" | "UNRESOLVED" | "CONFIRMED">("");
  const [chain, setChain] = useState<TieBreakChain>();
  const [loading, setLoading] = useState(true);
  const [chainLoading, setChainLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("Tie-break round");
  const [duration, setDuration] = useState("300");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<PendingDialog | null>(null);
  const actionGuard = useRef(false);

  useEffect(() => {
    let active = true;
    void tieBreakApi
      .scopes()
      .then((rows) => {
        if (!active) return;
        setScopes(rows);
        setScopeId((old) => (rows.some((row) => row.id === old) ? old : rows[0]?.id ?? ""));
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load unresolved ties");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  const filteredScopes = useMemo(() => {
    return scopes.filter((scope) => {
      if (eventFilter && scope.eventName !== eventFilter) return false;
      if (majorFilter && scope.majorId !== majorFilter) return false;
      if (categoryFilter && scope.category !== categoryFilter) return false;
      if (stateFilter === "UNRESOLVED" && scope.confirmedContestantId) return false;
      if (stateFilter === "CONFIRMED" && !scope.confirmedContestantId) return false;
      return true;
    });
  }, [scopes, eventFilter, majorFilter, categoryFilter, stateFilter]);

  const selected = filteredScopes.find((scope) => scope.id === scopeId) ?? filteredScopes[0];
  const activeScopeId = selected?.id ?? "";

  useEffect(() => {
    if (!activeScopeId) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setChainLoading(true);
      try {
        const value = await tieBreakApi.chain(activeScopeId);
        if (active) setChain(value);
      } catch (reason: unknown) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load tie-break rounds");
      } finally {
        if (active) setChainLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [activeScopeId, reload]);

  const eventOptions = useMemo(() => [...new Set(scopes.map((s) => s.eventName))], [scopes]);
  const majorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of scopes) map.set(s.majorId, s.majorName);
    return [...map.entries()].map(([id, majorName]) => ({ id, name: majorName }));
  }, [scopes]);

  const summary = useMemo(() => {
    const total = filteredScopes.length;
    const confirmed = filteredScopes.filter((s) => Boolean(s.confirmedContestantId)).length;
    const unresolved = total - confirmed;
    const rounds = filteredScopes.reduce((acc, s) => acc + s.chain.length, 0);
    return { total, unresolved, confirmed, rounds };
  }, [filteredScopes]);

  async function perform(action: () => Promise<unknown>, message: string) {
    if (actionGuard.current) return;
    actionGuard.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(message);
      setReload((n) => n + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The request could not be completed");
    } finally {
      actionGuard.current = false;
      setBusy(false);
    }
  }

  function requestCreateRound() {
    if (!selected) return;
    const seconds = Number(duration);
    if (!name.trim()) {
      setError("Enter a session name for the tie-break round.");
      return;
    }
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 43200) {
      setError("Duration must be between 1 and 43,200 seconds.");
      return;
    }
    setError("");
    setDialog({ kind: "create" });
  }

  async function confirmDialogAction() {
    if (!dialog || !selected) return;
    const pending = dialog;
    setDialog(null);
    if (pending.kind === "create") {
      const seconds = Number(duration);
      await perform(
        () => tieBreakApi.create({ scopeId: selected.id, name: name.trim(), durationSeconds: seconds }),
        "Tie-break session created in DRAFT. Mark it ready, then start it when appropriate.",
      );
    } else {
      await perform(
        () => tieBreakApi.confirm(selected.id, pending.contestantId),
        "Tie-break winner confirmed.",
      );
    }
  }

  async function action(sessionId: string, operation: "ready" | "pause" | "resume" | "complete" | "start") {
    await perform(() => runSessionAction(sessionId, operation), `Session ${operation} request completed.`);
  }

  async function refresh(sessionId: string) {
    await perform(() => tieBreakApi.refresh(sessionId), "Aggregate results refreshed.");
  }

  const tiedLeaders = selected
    ? (() => {
        const maxVotes = Math.max(0, ...selected.candidates.map((row) => row.voteCount ?? 0));
        return maxVotes > 0 ? selected.candidates.filter((candidate) => candidate.voteCount === maxVotes) : [];
      })()
    : [];

  const canCreateNext = Boolean(
    selected &&
      !selected.confirmedContestantId &&
      (selected.chain.length === 0 || ["TIED", "NO_VOTES"].includes(selected.chain.at(-1)?.resultStatus ?? "")),
  );

  return (
    <AdminLayout title="Tie-breaks">
      <div className="cc-page-heading">
        <div>
          <p className="cc-eyebrow">Result resolution</p>
          <h1>Tie-break Management</h1>
          <p>Resolve confirmed Round 1 top ties using independent tie-break voting rounds.</p>
        </div>
        <button
          className="cc-secondary"
          disabled={busy || loading}
          onClick={() => setReload((n) => n + 1)}
          type="button"
        >
          Refresh
        </button>
      </div>

      <ResultsTabs />

      <section className="cc-content-card cc-results-filters" aria-label="Tie-break filters">
        <label>
          Event
          <select value={eventFilter} onChange={(event) => setEventFilter(event.currentTarget.value)}>
            <option value="">All events</option>
            {eventOptions.map((eventName) => (
              <option key={eventName} value={eventName}>{eventName}</option>
            ))}
          </select>
        </label>
        <label>
          Major
          <select value={majorFilter} onChange={(event) => setMajorFilter(event.currentTarget.value)}>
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
            onChange={(event) => setCategoryFilter(event.currentTarget.value as "" | "KING" | "QUEEN")}
          >
            <option value="">All categories</option>
            <option value="KING">King</option>
            <option value="QUEEN">Queen</option>
          </select>
        </label>
        <label>
          Confirmation state
          <select
            value={stateFilter}
            onChange={(event) => setStateFilter(event.currentTarget.value as "" | "UNRESOLVED" | "CONFIRMED")}
          >
            <option value="">All states</option>
            <option value="UNRESOLVED">Unresolved ties</option>
            <option value="CONFIRMED">Confirmed via tie-break</option>
          </select>
        </label>
      </section>

      {error && (
        <div className="cc-content-card" style={{ marginBottom: 16 }}>
          <ErrorState>{error}</ErrorState>
          <div className="cc-results-actions" style={{ justifyContent: "center" }}>
            <button className="cc-secondary" onClick={() => setReload((n) => n + 1)} type="button">
              Retry
            </button>
          </div>
        </div>
      )}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {loading ? (
        <LoadingState>Loading unresolved Round 1 ties…</LoadingState>
      ) : scopes.length === 0 ? (
        <section className="cc-content-card">
          <EmptyState>No unresolved Round 1 ties or tie-break resolutions are available.</EmptyState>
          <div className="cc-results-actions" style={{ justifyContent: "center" }}>
            <Link className="cc-secondary" to="/admin/results">Back to Round 1 Results</Link>
          </div>
        </section>
      ) : (
        <>
          <div className="cc-results-stats">
            <article className="cc-content-card cc-results-stat">
              <h2>Tie-break scopes</h2>
              <strong>{summary.total}</strong>
              <p>Matching current filters</p>
            </article>
            <article className="cc-content-card cc-results-stat">
              <h2>Unresolved ties</h2>
              <strong>{summary.unresolved}</strong>
              <p>Awaiting unique positive winner</p>
            </article>
            <article className="cc-content-card cc-results-stat">
              <h2>Confirmed winners</h2>
              <strong>{summary.confirmed}</strong>
              <p>Resolved via tie-break</p>
            </article>
            <article className="cc-content-card cc-results-stat">
              <h2>Tie-break sessions</h2>
              <strong>{summary.rounds}</strong>
              <p>Total linked voting rounds</p>
            </article>
          </div>

          <section className="cc-content-card" style={{ marginBottom: 20 }}>
            <div className="cc-list-toolbar">
              <div>
                <h2>Result scopes</h2>
                <p>Select a scope to manage its tie-break session chain.</p>
              </div>
            </div>
            {filteredScopes.length === 0 ? (
              <EmptyState>No scopes match the selected filters.</EmptyState>
            ) : (
              <DataTable label="Tie-break result scopes">
                <thead>
                  <tr>
                    <th scope="col">Event &amp; session</th>
                    <th scope="col">Major</th>
                    <th scope="col">Category</th>
                    <th scope="col">Rounds</th>
                    <th scope="col">Result state</th>
                    <th scope="col">Confirmation</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredScopes.map((scope) => {
                    const lastRound = scope.chain.at(-1);
                    const isSelected = scope.id === selected?.id;
                    return (
                      <tr className={isSelected ? "cc-scope-list-row is-selected" : undefined} key={scope.id}>
                        <td>
                          <div className="cc-results-candidate">
                            <strong>{scope.eventName}</strong>
                            <small>{scope.sessionName}</small>
                          </div>
                        </td>
                        <td>{scope.majorName}</td>
                        <td><CategoryBadge category={scope.category} /></td>
                        <td>{scope.chain.length}</td>
                        <td>
                          <ResultStatusBadge
                            status={
                              scope.confirmedContestantId
                                ? "CONFIRMED"
                                : lastRound?.resultStatus ?? "TIED"
                            }
                          />
                        </td>
                        <td>
                          {scope.confirmedContestantId
                            ? "Confirmed"
                            : "Unresolved"}
                        </td>
                        <td>
                          <button
                            className="cc-secondary"
                            style={{ minHeight: 34, padding: "5px 12px", fontSize: 12 }}
                            onClick={() => {
                              setDialog(null);
                              setScopeId(scope.id);
                            }}
                            type="button"
                          >
                            {isSelected ? "Selected" : "Inspect"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            )}
          </section>

          {selected && (
            <section className="cc-content-card" aria-labelledby="tie-break-selected-heading">
              <div className="cc-results-scope-head">
                <div className="cc-results-scope-title">
                  <h2 id="tie-break-selected-heading" style={{ margin: 0, font: "600 22px Georgia, serif" }}>
                    {selected.eventName} — {selected.majorName}
                  </h2>
                  <CategoryBadge category={selected.category} />
                </div>
                <ResultStatusBadge
                  status={selected.confirmedContestantId ? "CONFIRMED" : "TIED"}
                />
              </div>

              <div className="cc-results-meta">
                <span>Source session: <strong>{selected.sessionName}</strong></span>
                <span>Major: <strong>{selected.majorName}</strong></span>
                <span>Tie-break rounds: <strong>{selected.chain.length}</strong></span>
              </div>

              {selected.confirmedContestantId && (
                <div className="cc-results-confirmed" role="status">
                  <strong>Winner confirmed and immutable</strong>
                  <span>
                    {(() => {
                      const winner = selected.candidates.find(
                        (candidate) => candidate.contestantId === selected.confirmedContestantId,
                      );
                      return winner
                        ? `Bib ${winner.bibNumber} · ${winner.name}`
                        : `Contestant ${selected.confirmedContestantId}`;
                    })()}
                  </span>
                  <span>
                    Confirmed by {selected.confirmedBy ?? "—"} · {formatResultDate(selected.confirmedAt)}
                  </span>
                </div>
              )}

              <div className="cc-results-scope" style={{ marginBottom: 18 }}>
                <div className="cc-results-scope-head">
                  <div className="cc-results-scope-title">
                    <h3>Original Round 1 tied leaders</h3>
                  </div>
                  <ResultStatusBadge status="TIED" label={`${tiedLeaders.length} tied`} />
                </div>
                <DataTable label="Original Round 1 tied leaders">
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">Candidate</th>
                      <th scope="col">Votes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tiedLeaders.map((candidate) => (
                      <tr className="cc-results-row-tied" key={candidate.contestantId}>
                        <td><span className="cc-results-rank is-first">#1</span></td>
                        <td>
                          <div className="cc-results-candidate">
                            <strong>{candidate.name}</strong>
                            <small>Bib {candidate.bibNumber}</small>
                          </div>
                        </td>
                        <td><strong>{candidate.voteCount ?? 0}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </div>

              <div className="cc-chain-rounds" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 650 }}>Tie-break rounds</h3>
                {chainLoading ? (
                  <LoadingState>Loading tie-break rounds…</LoadingState>
                ) : chain?.scope.id === selected.id && chain.rounds.length > 0 ? (
                  chain.rounds.map((round) => {
                    const lifecycle = asLifecycleStatus(round.lifecycle);
                    const rankedCandidates = rankByVotes(
                      round.candidates ?? [],
                      (candidate) => candidate.voteCount,
                      (candidate) => candidate.bibNumber,
                    );
                    const isLastRound = round.roundNumber === chain.rounds.at(-1)?.roundNumber;
                    const winnerCandidate = round.winnerContestantId
                      ? rankedCandidates.find((entry) => entry.item.contestantId === round.winnerContestantId)?.item
                      : undefined;
                    return (
                      <article className="cc-chain-card" key={round.sessionId}>
                        <div className="cc-chain-card-head">
                          <h4>Round {round.roundNumber}: {round.name}</h4>
                          <div className="cc-chain-badges">
                            {lifecycle ? <StatusBadge status={lifecycle} /> : <span className="cc-code">{round.lifecycle}</span>}
                            {round.resultStatus && <ResultStatusBadge status={round.resultStatus} />}
                          </div>
                        </div>
                        {rankedCandidates.length > 0 ? (
                          <DataTable label={`Tie-break round ${round.roundNumber} candidates`}>
                            <thead>
                              <tr>
                                <th scope="col">Rank</th>
                                <th scope="col">Candidate (snapshot)</th>
                                <th scope="col">Votes</th>
                                <th scope="col">Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rankedCandidates.map(({ item: candidate, rank, isTopTied }) => {
                                const isWinner = round.winnerContestantId === candidate.contestantId;
                                return (
                                  <tr
                                    className={
                                      isWinner
                                        ? "cc-results-row-winner"
                                        : isTopTied && round.resultStatus === "TIED"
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
                                    <td>
                                      {candidate.voteCount === null || candidate.voteCount === undefined
                                        ? "Tally not refreshed"
                                        : <strong>{candidate.voteCount.toLocaleString()}</strong>}
                                    </td>
                                    <td>
                                      {isWinner ? (
                                        <ResultStatusBadge status="RESOLVED" label="Unique leader" />
                                      ) : round.resultStatus === "TIED" && isTopTied ? (
                                        <ResultStatusBadge status="TIED" label="Tied" />
                                      ) : (
                                        <span style={{ color: "var(--muted)", fontSize: 12 }}>
                                          {candidate.voteCount === null || candidate.voteCount === undefined ? "Provisional" : "Calculated"}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </DataTable>
                        ) : (
                          <p style={{ margin: "6px 0", color: "var(--muted)", fontSize: 13 }}>
                            Eligible tied finalists will be snapshotted when the session starts.
                          </p>
                        )}
                        <div className="cc-results-actions">
                          {round.lifecycle === "DRAFT" && (
                            <button className="cc-secondary" disabled={busy} onClick={() => void action(round.sessionId, "ready")} type="button">
                              Mark ready
                            </button>
                          )}
                          {round.lifecycle === "READY" && (
                            <button className="cc-primary" disabled={busy} onClick={() => void action(round.sessionId, "start")} type="button">
                              Start
                            </button>
                          )}
                          {round.lifecycle === "RUNNING" && (
                            <>
                              <button className="cc-secondary" disabled={busy} onClick={() => void action(round.sessionId, "pause")} type="button">
                                Pause
                              </button>
                              <button className="cc-secondary" disabled={busy} onClick={() => void action(round.sessionId, "complete")} type="button">
                                Complete
                              </button>
                            </>
                          )}
                          {round.lifecycle === "PAUSED" && (
                            <button className="cc-primary" disabled={busy} onClick={() => void action(round.sessionId, "resume")} type="button">
                              Resume
                            </button>
                          )}
                          {round.lifecycle === "COMPLETED" && !selected.confirmedContestantId && (
                            <button className="cc-secondary" disabled={busy} onClick={() => void refresh(round.sessionId)} type="button">
                              Refresh aggregate results
                            </button>
                          )}
                          {round.resultStatus === "RESOLVED" &&
                            round.winnerContestantId &&
                            isLastRound &&
                            !selected.confirmedContestantId && (
                              <button
                                className="cc-primary"
                                disabled={busy}
                                onClick={() =>
                                  setDialog({
                                    kind: "confirm",
                                    contestantId: round.winnerContestantId!,
                                    label: winnerCandidate
                                      ? `Bib ${winnerCandidate.bibNumber} — ${winnerCandidate.name}`
                                      : `Contestant ${round.winnerContestantId}`,
                                  })
                                }
                                type="button"
                              >
                                Confirm unique winner
                              </button>
                            )}
                        </div>
                      </article>
                    );
                  })
                ) : (
                  <EmptyState>No tie-break sessions have been created for this scope yet.</EmptyState>
                )}
              </div>

              {canCreateNext && (
                <div className="cc-inline-form">
                  <label>
                    Session name
                    <input
                      maxLength={255}
                      onChange={(event) => setName(event.currentTarget.value)}
                      value={name}
                    />
                  </label>
                  <label>
                    Duration (seconds)
                    <input
                      max={43200}
                      min={1}
                      onChange={(event) => setDuration(event.currentTarget.value)}
                      type="number"
                      value={duration}
                    />
                  </label>
                  <button
                    className="cc-primary"
                    disabled={busy}
                    onClick={requestCreateRound}
                    type="button"
                  >
                    {selected.chain.length ? "Create next / replacement round" : "Create tie-break session"}
                  </button>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {dialog && (
        <ConfirmDialog
          title={dialog.kind === "create" ? "Create tie-break session" : "Confirm tie-break winner"}
          onCancel={() => setDialog(null)}
          onConfirm={() => void confirmDialogAction()}
        >
          {dialog.kind === "create" ? (
            <>
              Create a new tie-break session named <strong>{name.trim()}</strong> ({duration} seconds) using only the
              currently eligible tied contestants?
            </>
          ) : (
            <>
              Confirm <strong>{dialog.label}</strong> as the unique tie-break winner for{" "}
              <strong>{selected?.majorName}</strong> ({selected?.category})? This confirmation is immutable.
            </>
          )}
        </ConfirmDialog>
      )}
    </AdminLayout>
  );
}
