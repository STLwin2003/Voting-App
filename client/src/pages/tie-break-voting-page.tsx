import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { tieBreakApi } from "../services/tie-break";
import type { TieBreakCandidate, TieBreakStudentSession } from "../services/tie-break";

export function TieBreakVotingPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.status !== "ACTIVE" || user.role !== "STUDENT") return <Navigate replace to="/" />;
  return <TieBreakVotingContent />;
}

function TieBreakVotingContent() {
  const [sessions, setSessions] = useState<TieBreakStudentSession[]>([]);
  const [selected, setSelected] = useState("");
  const [candidates, setCandidates] = useState<TieBreakCandidate[]>([]);
  const [candidateId, setCandidateId] = useState("");
  const [detailsFor, setDetailsFor] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const guard = useRef(false);
  const sequence = useRef(0);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void tieBreakApi.studentSessions().then((rows) => { if (active) { setSessions(rows); setSelected((old) => rows.some((row) => row.id === old) ? old : rows[0]?.id ?? ""); } })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load sessions"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  useEffect(() => {
    const request = ++sequence.current;
    let active = true;
    if (!selected) return () => { active = false; };
    void Promise.all([tieBreakApi.finalists(selected), tieBreakApi.participation(selected)]).then(([rows, state]) => {
      if (active && sequence.current === request) { setCandidates(rows); setSubmitted(state); setDetailsFor(selected); }
    }).catch((reason: unknown) => {
      if (active && sequence.current === request) { setError(reason instanceof Error ? reason.message : "Could not load session details"); setDetailsFor(selected); }
    }).finally(() => { if (active && sequence.current === request) setLoading(false); });
    return () => { active = false; };
  }, [selected]);

  async function submit() {
    if (guard.current || !selected || !candidateId || submitted) return;
    guard.current = true; setBusy(true); setError(""); setNotice("");
    try {
      if (!window.confirm("Submit your one tie-break vote? This cannot be changed.")) return;
      await tieBreakApi.submit(selected, candidateId);
      setSubmitted(true); setNotice("Your vote was submitted.");
    } catch (reason) {
      const status = typeof reason === "object" && reason !== null && "status" in reason ? reason.status : 0;
      if (status === 409) {
        try {
          const eligible = await tieBreakApi.studentSessions();
          setSessions(eligible);
          if (eligible.some((row) => row.id === selected)) {
            const mine = await tieBreakApi.participation(selected);
            setSubmitted(mine);
            setNotice(mine ? "A ballot has already been recorded for this session." : "The session changed. Check availability and try again.");
          } else {
            setSubmitted(false); setSelected(""); setNotice("This session is no longer available. Your ballot status was not assumed.");
          }
        } catch { setError("The session changed, and its current participation status could not be loaded. Retry to check again."); }
      } else setError(reason instanceof Error ? reason.message : "Submission failed");
    } finally { guard.current = false; setBusy(false); }
  }

  const session = sessions.find((row) => row.id === selected);
  return <main className="admin-shell">
      <header className="admin-topbar"><Link className="admin-brand" to="/">Voting System</Link><nav className="student-voting-nav"><Link to="/vote/round-1">Round 1</Link><Link to="/vote/round-2">Round 2</Link><Link aria-current="page" to="/vote/tie-break">Tie-break</Link><Link to="/vote/round-2-runoff">Round 2 Runoff</Link></nav></header>
    <section className="admin-content"><div className="admin-heading-row"><div><p className="admin-eyebrow">STUDENT VOTING</p><h1>Tie-break vote</h1><p className="admin-description">Choose one eligible contestant in the tied category. Your vote cannot be changed after submission.</p></div></div>
      {error && <div role="alert" className="round-two-error"><p>{error}</p><button type="button" onClick={() => setReload((n) => n + 1)}>Retry</button></div>}
      {notice && <p role="status" className="round-two-deadline">{notice}</p>}
      {loading ? <p role="status">Loading tie-break voting…</p> : sessions.length === 0 ? <p role="status">No active tie-break sessions are available.</p> : <>
        <label className="major-search">Session<select value={selected} onChange={(event) => { setCandidates([]); setCandidateId(""); setSubmitted(false); setDetailsFor(""); setError(""); setNotice(""); setSelected(event.target.value); }}>{sessions.map((row) => <option key={row.id} value={row.id}>{row.eventName} · {row.majorName} · {row.category} · Round {row.roundNumber}</option>)}</select></label>
        {session && <p className="round-two-deadline">{session.name} · closes {new Date(session.deadlineAt).toLocaleString()}</p>}
        {selected && detailsFor !== selected && <p role="status">Loading session details…</p>}
        {submitted ? <div role="status" className="round-two-submitted"><strong>Vote submitted</strong><span>Your ballot is recorded for this session.</span></div> : <fieldset disabled={busy || loading} className="round-two-category"><legend>Choose one finalist</legend>
          {candidates.map((candidate) => <label className={`round-two-candidate${candidateId === candidate.contestantId ? " is-selected" : ""}`} key={candidate.contestantId}><input type="radio" name="tie-break-contestant" value={candidate.contestantId} checked={candidateId === candidate.contestantId} onChange={() => setCandidateId(candidate.contestantId)} /><span><strong>{candidate.name}</strong><small>Bib {candidate.bibNumber}</small></span></label>)}
          <div className="round-two-actions"><button className="auth-submit" type="button" disabled={!candidateId || busy} onClick={() => void submit()}>{busy ? "Submitting…" : "Review and submit vote"}</button></div>
        </fieldset>}
      </>}
    </section>
  </main>;
}
