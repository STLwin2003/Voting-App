import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  getRoundTwoFinalists,
  getRoundTwoParticipation,
  listRoundTwoSessions,
  RoundTwoApiError,
  submitRoundTwoBallot,
} from "../services/round-two-voting";
import type { RoundTwoFinalist, RoundTwoFinalistGroup, RoundTwoSession } from "../types/round-two-voting";

function safeError(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed. Please retry.";
}

function formatDeadline(value: string): string {
  return new Date(value).toLocaleString();
}

export function RoundTwoVotingPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.status !== "ACTIVE" || user.role !== "STUDENT") return <Navigate replace to="/" />;
  return <RoundTwoVotingContent />;
}

function RoundTwoVotingContent() {
  const [sessions, setSessions] = useState<RoundTwoSession[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [finalists, setFinalists] = useState<RoundTwoFinalistGroup[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [kingId, setKingId] = useState("");
  const [queenId, setQueenId] = useState("");
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [accessBlocked, setAccessBlocked] = useState(false);
  const [sessionsError, setSessionsError] = useState("");
  const [detailsError, setDetailsError] = useState("");
  const [notice, setNotice] = useState("");
  const [sessionsReload, setSessionsReload] = useState(0);
  const [detailsReload, setDetailsReload] = useState(0);
  const requestSequence = useRef(0);
  const submitGuard = useRef(false);

  const reloadSessions = useCallback(() => {
    setSessionsLoading(true);
    setSessionsError("");
    setAccessBlocked(false);
    setSessionsReload((value) => value + 1);
  }, []);
  const retryDetails = useCallback(() => setDetailsReload((value) => value + 1), []);

  useEffect(() => {
    let current = true;
    void listRoundTwoSessions().then((items) => {
      if (!current) return;
      setSessions(items);
      setSessionId((selected) => items.some((item) => item.id === selected) ? selected : items[0]?.id ?? "");
      setUnavailable(false);
    }).catch((error: unknown) => {
      if (current) {
        setSessionsError(safeError(error));
        if (error instanceof RoundTwoApiError && (error.status === 401 || error.status === 403)) setAccessBlocked(true);
      }
    }).finally(() => {
      if (current) setSessionsLoading(false);
    });
    return () => { current = false; };
  }, [sessionsReload]);

  useEffect(() => {
    const requestId = requestSequence.current + 1;
    requestSequence.current = requestId;
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current) return;
      setFinalists([]);
      setSubmitted(false);
      setKingId("");
      setQueenId("");
      setConfirming(false);
      setDetailsError("");
      setNotice("");
      setUnavailable(false);
      if (!sessionId) {
        setDetailsLoading(false);
        return;
      }
      setDetailsLoading(true);
      return Promise.all([
        getRoundTwoFinalists(sessionId),
        getRoundTwoParticipation(sessionId),
      ]);
    }).then((result) => {
      if (!result) return;
      const [groups, participation] = result;
      if (!current || requestSequence.current !== requestId) return;
      setFinalists(groups);
      setSubmitted(participation.submitted);
    }).catch((error: unknown) => {
      if (!current || requestSequence.current !== requestId) return;
      setDetailsError(safeError(error));
      if (error instanceof RoundTwoApiError && (error.status === 404 || error.status === 409)) setUnavailable(true);
      if (error instanceof RoundTwoApiError && (error.status === 401 || error.status === 403)) setAccessBlocked(true);
    }).finally(() => {
      if (current && requestSequence.current === requestId) setDetailsLoading(false);
    });
    return () => { current = false; };
  }, [sessionId, detailsReload]);

  const chosenKing = finalists.flatMap((group) => group.candidates).find((candidate) => candidate.contestantId === kingId);
  const chosenQueen = finalists.flatMap((group) => group.candidates).find((candidate) => candidate.contestantId === queenId);
  const blocked = submitted || submitting || detailsLoading || unavailable || accessBlocked;

  function choose(category: "KING" | "QUEEN", candidate: RoundTwoFinalist) {
    if (category === "KING") {
      setKingId(candidate.contestantId);
      if (queenId === candidate.contestantId) setQueenId("");
    } else {
      setQueenId(candidate.contestantId);
      if (kingId === candidate.contestantId) setKingId("");
    }
  }

  async function recoverConflict(selectedSessionId: string) {
    const requestId = requestSequence.current + 1;
    requestSequence.current = requestId;
    const [sessionResult, participationResult] = await Promise.allSettled([
      listRoundTwoSessions(),
      getRoundTwoParticipation(selectedSessionId),
    ]);
    if (requestSequence.current !== requestId) return;

    if (sessionResult.status === "fulfilled") {
      setSessions(sessionResult.value);
      const remainsEligible = sessionResult.value.some((session) => session.id === selectedSessionId);
      setUnavailable(!remainsEligible);
      if (!remainsEligible) {
        setDetailsError("This session is no longer accepting ballots.");
        setFinalists([]);
      }
    } else {
      setSessionsError(safeError(sessionResult.reason));
    }

    if (participationResult.status === "fulfilled") {
      setSubmitted(participationResult.value.submitted);
      if (participationResult.value.submitted) {
        setKingId("");
        setQueenId("");
        setConfirming(false);
        setNotice("A ballot has already been submitted for this session.");
      }
    } else if (participationResult.reason instanceof RoundTwoApiError &&
      (participationResult.reason.status === 404 || participationResult.reason.status === 409)) {
      setUnavailable(true);
      setDetailsError("This session is no longer accepting ballots.");
    } else {
      setDetailsError(safeError(participationResult.reason));
    }
  }

  async function confirmSubmission() {
    if (!sessionId || !kingId || !queenId || !chosenKing || !chosenQueen || blocked || submitGuard.current) return;
    submitGuard.current = true;
    setSubmitting(true);
    setDetailsError("");
    setNotice("");
    try {
      await submitRoundTwoBallot({
        sessionId,
        kingContestantId: kingId,
        queenContestantId: queenId,
      });
      setSubmitted(true);
      setKingId("");
      setQueenId("");
      setConfirming(false);
      setNotice("Your final ballot was submitted successfully.");
    } catch (error: unknown) {
      setDetailsError(safeError(error));
      setConfirming(false);
      if (error instanceof RoundTwoApiError && error.status === 409) {
        await recoverConflict(sessionId);
      } else if (error instanceof RoundTwoApiError && (error.status === 404 || error.status === 401 || error.status === 403)) {
        if (error.status === 401 || error.status === 403) setAccessBlocked(true);
        if (error.status === 404) setUnavailable(true);
        if (error.status === 404) {
          setFinalists([]);
          reloadSessions();
        }
      }
    } finally {
      submitGuard.current = false;
      setSubmitting(false);
    }
  }

  return (
    <main className="admin-page">
      <header className="admin-topbar">
        <Link className="admin-brand" to="/"><span className="brand-mark" aria-hidden="true">C</span>Campus Crown</Link>
        <nav className="student-voting-nav" aria-label="Student voting rounds">
          <Link to="/vote/round-1">Round 1</Link>
          <Link aria-current="page" to="/vote/round-2">Round 2</Link>
          <Link to="/vote/tie-break">Tie-break</Link>
          <Link to="/vote/round-2-runoff">Round 2 Runoff</Link>
        </nav>
      </header>

      <section className="admin-content" aria-labelledby="round-two-heading">
        <p className="auth-kicker">STUDENT VOTING</p>
        <div className="admin-heading-row">
          <div>
            <h1 id="round-two-heading">Round 2 voting</h1>
            <p className="admin-description">Choose one King finalist and one Queen finalist. Your ballot is final after submission.</p>
          </div>
        </div>

        {sessionsError && <div className="round-two-error" role="alert"><p>{sessionsError}</p>
          {accessBlocked && <Link to="/login">Sign in again</Link>}
          <button className="admin-secondary-button" disabled={sessionsLoading} onClick={reloadSessions} type="button">Retry sessions</button>
        </div>}
        {detailsError && <div className="round-two-error" role="alert">
          <p>{detailsError}</p>
          {accessBlocked && <Link to="/login">Sign in again</Link>}
          {!unavailable && !accessBlocked && sessionId && <button className="admin-secondary-button" disabled={detailsLoading || submitting} onClick={retryDetails} type="button">Retry session details</button>}
          {unavailable && <button className="admin-secondary-button" disabled={sessionsLoading} onClick={reloadSessions} type="button">Refresh available sessions</button>}
        </div>}
        {notice && <p className="auth-message success-text" role="status">{notice}</p>}

        <section className="admin-panel" aria-labelledby="round-two-session-heading">
          <h2 id="round-two-session-heading">Voting session</h2>
          {sessionsLoading ? <p className="admin-state" role="status">Loading eligible sessions…</p> : sessionsError ? null : sessions.length === 0 ? (
            <p className="admin-state">No Round 2 sessions are currently accepting ballots.</p>
          ) : (
            <label className="results-session-select">
              Select an eligible session
              <select value={sessionId} disabled={submitting} onChange={(event) => {
                requestSequence.current += 1;
                setFinalists([]);
                setSubmitted(false);
                setKingId("");
                setQueenId("");
                setConfirming(false);
                setDetailsLoading(true);
                setDetailsError("");
                setNotice("");
                setSessionId(event.currentTarget.value);
              }}>
                {sessions.map((session) => <option key={session.id} value={session.id}>{session.eventName} — {session.name}</option>)}
              </select>
            </label>
          )}
          {sessionId && sessions.find((session) => session.id === sessionId) && (
            <p className="round-two-deadline">Deadline {formatDeadline(sessions.find((session) => session.id === sessionId)!.deadlineAt)}</p>
          )}
        </section>

        {sessionId && !unavailable && <section className="admin-panel" aria-labelledby="finalists-heading">
          <div className="round-two-section-heading">
            <div><h2 id="finalists-heading">Confirmed finalists</h2><p className="admin-description">Finalists are grouped by their source major. You may choose across majors.</p></div>
            <button className="admin-secondary-button" disabled={detailsLoading || submitting} onClick={retryDetails} type="button">Refresh ballot status</button>
          </div>
          {detailsLoading ? <p className="admin-state" role="status">Loading finalists and your participation status…</p> : submitted ? (
            <div className="round-two-submitted" role="status"><strong>Ballot submitted</strong><span>Your final ballot has been recorded for this session. It cannot be edited or submitted again.</span></div>
          ) : finalists.length === 0 ? (
            <p className="admin-state">No finalist snapshot is available for this session.</p>
          ) : (
            <>
              <div className="round-two-finalist-groups">
                {finalists.map((group) => (
                  <section className="round-two-major" key={group.major.id} aria-labelledby={`round-two-major-${group.major.id}`}>
                    <h3 id={`round-two-major-${group.major.id}`}>{group.major.name}</h3>
                    {(["KING", "QUEEN"] as const).map((category) => {
                      const categoryCandidates = group.candidates.filter((candidate) => candidate.category === category);
                      return <fieldset className="round-two-category" key={category} disabled={blocked || confirming}>
                        <legend>{category} finalists</legend>
                        {categoryCandidates.length === 0 ? <p className="round-two-empty-category">No {category.toLowerCase()} finalists are listed for this major.</p> : categoryCandidates.map((candidate) => {
                          const selected = category === "KING" ? kingId === candidate.contestantId : queenId === candidate.contestantId;
                          return <label className={`round-two-candidate${selected ? " is-selected" : ""}`} key={candidate.contestantId}>
                            <input
                              type="radio"
                              name={`round-two-${category.toLowerCase()}`}
                              value={candidate.contestantId}
                              checked={selected}
                              onChange={() => choose(category, candidate)}
                            />
                            <span><strong>{candidate.name}</strong><small>Bib {candidate.bibNumber} · {category} · {group.major.name}</small></span>
                          </label>;
                        })}
                      </fieldset>;
                    })}
                  </section>
                ))}
              </div>
              <div className="round-two-actions">
                <button className="auth-submit" disabled={blocked || !kingId || !queenId} onClick={() => setConfirming(true)} type="button">Review ballot</button>
              </div>
              {confirming && chosenKing && chosenQueen && <section className="round-two-confirm" aria-labelledby="confirm-ballot-heading">
                <h3 id="confirm-ballot-heading">Confirm your final ballot</h3>
                <p>Check your selections. Once submitted, this ballot cannot be edited.</p>
                <ul>
                  <li><strong>KING</strong> — {chosenKing.name}, Bib {chosenKing.bibNumber} ({finalists.find((group) => group.candidates.some((candidate) => candidate.contestantId === kingId))?.major.name})</li>
                  <li><strong>QUEEN</strong> — {chosenQueen.name}, Bib {chosenQueen.bibNumber} ({finalists.find((group) => group.candidates.some((candidate) => candidate.contestantId === queenId))?.major.name})</li>
                </ul>
                <div className="round-two-actions">
                  <button className="auth-submit" disabled={submitting} onClick={() => void confirmSubmission()} type="button">{submitting ? "Submitting…" : "Confirm and submit final ballot"}</button>
                  <button className="admin-secondary-button" disabled={submitting} onClick={() => setConfirming(false)} type="button">Cancel</button>
                </div>
              </section>}
            </>
          )}
        </section>}
      </section>
    </main>
  );
}
