import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { roundTwoRunoffApi } from "../services/round-two-runoff";

type Session = { id: string; name: string; eventName: string; category: "KING" | "QUEEN"; sequence: number; deadlineAt: string };
type Candidate = { contestantId: string; name: string; bibNumber: string; majorName: string };

export function RoundTwoRunoffVotingPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.status !== "ACTIVE" || user.role !== "STUDENT") return <Navigate replace to="/" />;
  return <Content />;
}

function Content() {
  const [sessions, setSessions] = useState<Session[]>([]); const [selected, setSelected] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]); const [category, setCategory] = useState<"KING" | "QUEEN">("KING");
  const [candidateId, setCandidateId] = useState(""); const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const lock = useRef(false); const request = useRef(0);
  async function loadSessions() { try { const rows = await roundTwoRunoffApi.studentSessions(); setSessions(rows); setSelected((old) => rows.some((row) => row.id === old) ? old : rows[0]?.id ?? ""); } catch (e) { setError(e instanceof Error ? e.message : "Could not load runoff sessions"); } finally { setLoading(false); } }
  useEffect(() => { let active = true; void roundTwoRunoffApi.studentSessions().then((rows) => { if (active) { setSessions(rows); setSelected((old) => rows.some((row) => row.id === old) ? old : rows[0]?.id ?? ""); } }).catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : "Could not load runoff sessions"); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, []);
  useEffect(() => { const current = ++request.current; if (!selected) return; void Promise.all([roundTwoRunoffApi.session(selected), roundTwoRunoffApi.participation(selected)]).then(([detail, mine]) => { if (current === request.current) { setCandidates(detail.finalists); setCategory(detail.session.category); setSubmitted(mine); } }).catch((e: unknown) => { if (current === request.current) setError(e instanceof Error ? e.message : "Could not load runoff details"); }).finally(() => { if (current === request.current) setLoading(false); }); }, [selected]);
  async function submit() { if (!selected || !candidateId || submitted || lock.current) return; if (!window.confirm("Submit your one runoff vote? It cannot be changed.")) return; lock.current = true; setBusy(true); setError(""); try { await roundTwoRunoffApi.submit(selected, candidateId); setSubmitted(true); setNotice("Your runoff vote was submitted."); } catch (e) { setError(e instanceof Error ? e.message : "Vote submission failed"); } finally { lock.current = false; setBusy(false); } }
  const active = sessions.find((session) => session.id === selected);
  return <main className="admin-shell"><header className="admin-topbar"><Link className="admin-brand" to="/">Voting System</Link><nav className="student-voting-nav"><Link to="/vote/round-1">Round 1</Link><Link to="/vote/round-2">Round 2</Link><Link to="/vote/tie-break">Tie-break</Link><Link aria-current="page" to="/vote/round-2-runoff">Round 2 Runoff</Link></nav></header>
    <section className="admin-content"><div className="admin-heading-row"><div><p className="admin-eyebrow">STUDENT VOTING</p><h1>Round 2 runoff vote</h1><p className="admin-description">Choose one finalist in this category. Your vote cannot be changed.</p></div></div>
      {error && <p role="alert" className="round-two-error">{error}</p>}{notice && <p role="status" className="round-two-deadline">{notice}</p>}
      {loading && sessions.length === 0 ? <p role="status">Loading runoff sessions…</p> : sessions.length === 0 ? <p role="status">No active Round 2 runoff sessions are available.</p> : <>
        <label className="major-search">Runoff session<select value={selected} onChange={(event) => { setCandidates([]); setSubmitted(false); setCandidateId(""); setError(""); setSelected(event.currentTarget.value); setNotice(""); }}>{sessions.map((session) => <option key={session.id} value={session.id}>{session.eventName} · {session.category} · Runoff {session.sequence}</option>)}</select></label>
        {active && <p className="round-two-deadline">{active.name} · closes {new Date(active.deadlineAt).toLocaleString()}</p>}
        {submitted ? <div role="status" className="round-two-submitted"><strong>Vote submitted</strong><span>Your ballot is recorded for this runoff session.</span></div> : <fieldset disabled={busy || loading} className="round-two-category"><legend>Choose one {category} finalist</legend>
          {candidates.map((candidate) => <label className={`round-two-candidate${candidateId === candidate.contestantId ? " is-selected" : ""}`} key={candidate.contestantId}><input type="radio" name="runoff-contestant" value={candidate.contestantId} checked={candidateId === candidate.contestantId} onChange={() => setCandidateId(candidate.contestantId)} /><span><strong>{candidate.name}</strong><small>Bib {candidate.bibNumber} · {candidate.majorName}</small></span></label>)}
          <div className="round-two-actions"><button className="auth-submit" type="button" disabled={!candidateId || busy || loading} onClick={() => void submit()}>{busy ? "Submitting…" : "Review and submit vote"}</button></div>
        </fieldset>}
      </>}
      <button className="admin-secondary-button" type="button" onClick={() => void loadSessions()} disabled={loading}>Refresh sessions</button>
    </section></main>;
}
