import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { runSessionAction } from "../services/sessions";
import { tieBreakApi } from "../services/tie-break";
import type { TieBreakChain, TieBreakScope } from "../services/tie-break";

export function TieBreakManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.status !== "ACTIVE" || (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN")) return <Navigate replace to="/" />;
  return <TieBreakManagementContent />;
}

function TieBreakManagementContent() {
  const [scopes, setScopes] = useState<TieBreakScope[]>([]);
  const [scopeId, setScopeId] = useState("");
  const [chain, setChain] = useState<TieBreakChain>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("Tie-break round");
  const [duration, setDuration] = useState("300");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const actionGuard = useRef(false);
  useEffect(() => {
    let active = true;
    void tieBreakApi.scopes().then((rows) => { if (active) { setScopes(rows); setScopeId((old) => rows.some((row) => row.id === old) ? old : rows[0]?.id ?? ""); } })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load unresolved ties"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);
  useEffect(() => {
    let active = true;
    if (!scopeId) return () => { active = false; };
    void tieBreakApi.chain(scopeId).then((value) => { if (active) setChain(value); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load tie-break rounds"); });
    return () => { active = false; };
  }, [scopeId, reload]);

  const selected = scopes.find((scope) => scope.id === scopeId);
  async function perform(action: () => Promise<unknown>, message: string) {
    if (actionGuard.current) return;
    actionGuard.current = true; setBusy(true); setError(""); setNotice("");
    try { await action(); setNotice(message); setReload((n) => n + 1); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The request could not be completed"); }
    finally { actionGuard.current = false; setBusy(false); }
  }
  async function createRound() {
    if (!selected) return;
    const seconds = Number(duration);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 43200) { setError("Duration must be between 1 and 43,200 seconds."); return; }
    if (!window.confirm("Create the next tie-break session using only the currently eligible tied contestants?")) return;
    await perform(async () => {
      const created = await tieBreakApi.create({ scopeId: selected.id, name: name.trim(), durationSeconds: seconds });
      return created;
    }, "Tie-break session created in DRAFT. Mark it ready, then start it when appropriate.");
  }
  async function action(sessionId: string, operation: "ready" | "pause" | "resume" | "complete" | "start") {
    await perform(() => runSessionAction(sessionId, operation), `Session ${operation} request completed.`);
  }
  async function refresh(sessionId: string) { await perform(() => tieBreakApi.refresh(sessionId), "Aggregate results refreshed."); }
  async function confirmWinner(contestantId: string) {
    if (!selected || !window.confirm("Confirm this unique tie-break winner? This confirmation is immutable.")) return;
    await perform(() => tieBreakApi.confirm(selected.id, contestantId), "Tie-break winner confirmed.");
  }

  return <main className="admin-page"><header className="admin-topbar"><Link className="admin-brand" to="/">Campus Crown</Link><nav className="admin-nav" aria-label="Administration"><Link to="/admin/majors">Majors</Link><Link to="/admin/contestants">Contestants</Link><Link to="/admin/sessions">Sessions</Link><Link to="/admin/results">Results</Link><Link aria-current="page" to="/admin/tie-breaks">Tie-breaks</Link></nav></header>
    <section className="admin-content"><div className="admin-heading-row"><div><p className="admin-eyebrow">RESULT RESOLUTION</p><h1>Tie-break management</h1><p className="admin-description">Create voting rounds only for confirmed Round 1 top ties. Winner confirmation is available only after a unique positive leader is recorded.</p></div><button type="button" className="admin-add-button" disabled={busy} onClick={() => setReload((n) => n + 1)}>Refresh</button></div>
      {error && <div role="alert" className="round-two-error"><p>{error}</p><button type="button" onClick={() => setReload((n) => n + 1)}>Retry</button></div>}{notice && <p role="status" className="round-two-deadline">{notice}</p>}
      {loading ? <p role="status">Loading unresolved ties…</p> : scopes.length === 0 ? <p role="status">No unresolved Round 1 ties are available.</p> : <>
        <label className="major-search">Result scope<select value={scopeId} onChange={(event) => setScopeId(event.target.value)}>{scopes.map((scope) => <option key={scope.id} value={scope.id}>{scope.eventName} · {scope.majorName} · {scope.category}</option>)}</select></label>
        {selected && <section className="tie-break-panel"><h2>{selected.eventName} — {selected.majorName} — {selected.category}</h2><h3>Round 1 tied leaders</h3><ul>{selected.candidates.filter((candidate) => candidate.voteCount === Math.max(...selected.candidates.map((row) => row.voteCount ?? 0))).map((candidate) => <li key={candidate.contestantId}>Bib {candidate.bibNumber} · {candidate.name} — {candidate.voteCount} votes</li>)}</ul>
          {selected.confirmedContestantId && <p role="status"><strong>Winner confirmed and immutable.</strong> {(() => { const winner = selected.candidates.find((candidate) => candidate.contestantId === selected.confirmedContestantId); return winner ? `Bib ${winner.bibNumber} · ${winner.name}` : `Contestant ${selected.confirmedContestantId}`; })()}; confirmed by {selected.confirmedBy} at {selected.confirmedAt ? new Date(selected.confirmedAt).toLocaleString() : "time unavailable"}.</p>}
          {chain?.scope.id === scopeId && chain.rounds.map((round) => <article className="tie-break-round" key={round.sessionId}><h3>Round {round.roundNumber}: {round.name}</h3><p>Status: {round.lifecycle}{round.resultStatus ? ` · result ${round.resultStatus}` : ""}</p>
            {round.candidates?.map((candidate) => <p key={candidate.contestantId}>Bib {candidate.bibNumber} · {candidate.name}{candidate.voteCount === null ? " · tally not refreshed" : `: ${candidate.voteCount} votes`}</p>)}
            <div className="round-two-actions">{round.lifecycle === "DRAFT" && <button type="button" disabled={busy} onClick={() => void action(round.sessionId, "ready")}>Mark ready</button>}{round.lifecycle === "READY" && <button type="button" disabled={busy} onClick={() => void action(round.sessionId, "start")}>Start</button>}{round.lifecycle === "RUNNING" && <><button type="button" disabled={busy} onClick={() => void action(round.sessionId, "pause")}>Pause</button><button type="button" disabled={busy} onClick={() => void action(round.sessionId, "complete")}>Complete</button></>}{round.lifecycle === "PAUSED" && <button type="button" disabled={busy} onClick={() => void action(round.sessionId, "resume")}>Resume</button>}{round.lifecycle === "COMPLETED" && !selected.confirmedContestantId && <button type="button" disabled={busy} onClick={() => void refresh(round.sessionId)}>Refresh aggregate results</button>}</div>
            {round.resultStatus === "RESOLVED" && round.winnerContestantId && round.roundNumber === chain.rounds.at(-1)?.roundNumber && !selected.confirmedContestantId && <button type="button" disabled={busy} onClick={() => void confirmWinner(round.winnerContestantId!)}>Confirm unique winner</button>}
          </article>)}
          {selected.chain.length === 0 || ["TIED", "NO_VOTES"].includes(selected.chain.at(-1)?.resultStatus ?? "") ? <div className="tie-break-create"><label>Session name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={255} /></label><label>Duration (seconds)<input type="number" min="1" max="43200" value={duration} onChange={(event) => setDuration(event.target.value)} /></label><button type="button" className="auth-submit" disabled={busy} onClick={() => void createRound()}>{selected.chain.length ? "Create next / replacement round" : "Create tie-break session"}</button></div> : null}
        </section>}
      </>}
    </section></main>;
}
