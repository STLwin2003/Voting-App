import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  getRoundOneProgress,
  listRoundOneContestants,
  listRoundOneSessions,
  submitRoundOneBallot,
} from "../services/round-one-voting";
import type { RoundOneContestant, RoundOneProgress, RoundOneSessionOption } from "../services/round-one-voting";

function message(error: unknown) { return error instanceof Error ? error.message : "The request could not be completed"; }

export function RoundOneVotingPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "STUDENT") return <Navigate replace to="/" />;
  return <RoundOneVotingContent />;
}

function RoundOneVotingContent() {
  const [sessions, setSessions] = useState<RoundOneSessionOption[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [progress, setProgress] = useState<RoundOneProgress>();
  const [majorId, setMajorId] = useState("");
  const [contestants, setContestants] = useState<RoundOneContestant[]>([]);
  const [kingBib, setKingBib] = useState("");
  const [queenBib, setQueenBib] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let current = true;
    void listRoundOneSessions().then((items) => {
      if (!current) return;
      setSessions(items);
      setSessionId(items[0]?.id ?? "");
    }).catch((reason: unknown) => { if (current) setError(message(reason)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    let current = true;
    void getRoundOneProgress(sessionId).then((value) => { if (current) setProgress(value); })
      .catch((reason: unknown) => { if (current) setError(message(reason)); });
    return () => { current = false; };
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || !majorId) return;
    let current = true;
    void listRoundOneContestants(sessionId, majorId).then((items) => { if (current) setContestants(items); })
      .catch((reason: unknown) => { if (current) setError(message(reason)); });
    return () => { current = false; };
  }, [sessionId, majorId]);

  async function handleSubmit() {
    if (!sessionId || !majorId || !kingBib || !queenBib || submitting) return;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      await submitRoundOneBallot({ sessionId, majorId, kingBibNumber: kingBib, queenBibNumber: queenBib });
      setNotice("Your ballot was submitted.");
      setMajorId("");
      setProgress(await getRoundOneProgress(sessionId));
    } catch (reason: unknown) { setError(message(reason)); }
    finally { setSubmitting(false); }
  }

  const kings = contestants.filter((contestant) => contestant.category === "KING");
  const queens = contestants.filter((contestant) => contestant.category === "QUEEN");
  return (
    <main className="management-page">
      <header className="management-header">
        <div><p className="eyebrow">CAMPUS CROWN</p><h1>Round 1 voting</h1><p>Choose one King and one Queen for each required major.</p></div>
        <nav className="student-voting-nav" aria-label="Student voting rounds">
          <Link aria-current="page" to="/vote/round-1">Round 1</Link>
          <Link to="/vote/round-2">Round 2</Link>
          <Link to="/vote/tie-break">Tie-break</Link>
          <Link to="/vote/round-2-runoff">Round 2 Runoff</Link>
        </nav>
      </header>
      {loading && <p role="status">Loading voting sessions…</p>}
      {!loading && sessions.length === 0 && <p>No active Round 1 sessions are accepting votes.</p>}
      {sessions.length > 0 && <label>Voting session
        <select value={sessionId} onChange={(event) => { setMajorId(""); setContestants([]); setSessionId(event.target.value); setNotice(""); }}>
          {sessions.map((session) => <option key={session.id} value={session.id}>{session.eventName} — {session.name}</option>)}
        </select>
      </label>}
      {progress?.session.id === sessionId && <>
        <p aria-live="polite">Completed {progress.completedMajors} of {progress.totalMajors} majors. {progress.pendingMajors} pending.</p>
        <ul className="voting-major-list">
          {progress.majors.map((major) => <li key={major.id}>
            <span>{major.name} ({major.code}) — {major.completed ? "Completed" : major.available ? "Available" : "Unavailable"}</span>
            {!major.completed && <button disabled={!major.available} onClick={() => { setContestants([]); setKingBib(""); setQueenBib(""); setMajorId(major.id); setError(""); }} type="button">Vote</button>}
          </li>)}
        </ul>
      </>}
      {majorId && progress?.session.id === sessionId && <section aria-labelledby="ballot-heading">
        <h2 id="ballot-heading">Vote for {progress.majors.find((major) => major.id === majorId)?.name}</h2>
        <label>KING
          <select value={kingBib} onChange={(event) => setKingBib(event.target.value)}>
            <option value="">Choose a King</option>
            {kings.map((contestant) => <option key={contestant.id} value={contestant.bibNumber}>{contestant.name} (Bib {contestant.bibNumber})</option>)}
          </select>
        </label>
        <label>QUEEN
          <select value={queenBib} onChange={(event) => setQueenBib(event.target.value)}>
            <option value="">Choose a Queen</option>
            {queens.map((contestant) => <option key={contestant.id} value={contestant.bibNumber}>{contestant.name} (Bib {contestant.bibNumber})</option>)}
          </select>
        </label>
        <button disabled={submitting || !kingBib || !queenBib} onClick={() => void handleSubmit()} type="button">{submitting ? "Submitting…" : "Submit ballot"}</button>
        <button disabled={submitting} onClick={() => setMajorId("")} type="button">Cancel</button>
      </section>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {notice && <p className="success-text" role="status">{notice}</p>}
    </main>
  );
}
