import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import {
  CrownCrest,
  IconArrowBack,
  IconCheck,
  IconDiamond,
  IconEye,
  IconEyeOff,
  IconFaceKing,
  IconFaceQueen,
  IconHowToVote,
  IconLock,
  IconShieldLock,
  IconTimer,
} from "../components/icons/StitchIcons";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  unifiedElectionApi,
  type UnifiedCandidate,
  type VoterUnifiedSession,
} from "../services/unified-election";
import "./unified-voting.css";

function formatClock(deadlineAt: string | null, now: number): string {
  if (!deadlineAt) return "--:--:--";
  const ms = Math.max(0, new Date(deadlineAt).getTime() - now);
  const secs = Math.ceil(ms / 1000);
  return `${String(Math.floor(secs / 3600)).padStart(2, "0")}:${String(
    Math.floor((secs / 60) % 60),
  ).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
}

function normalizeBib(raw: string): string {
  return raw.trim().replace(/^#/, "").replace(/^0+/, "") || "0";
}

function matchByBib(candidates: UnifiedCandidate[], raw: string): UnifiedCandidate | undefined {
  const cleaned = raw.trim().replace(/^#/, "");
  if (!cleaned) return undefined;
  const exact = candidates.find((c) => c.bibNumber.replace(/^#/, "").toLowerCase() === cleaned.toLowerCase());
  if (exact) return exact;
  if (/^\d+$/.test(cleaned)) {
    const norm = normalizeBib(cleaned);
    return candidates.find((c) => {
      const b = c.bibNumber.replace(/^#/, "");
      return /^\d+$/.test(b) && normalizeBib(b) === norm;
    });
  }
  return undefined;
}

export function UnifiedVotingPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  return <UnifiedVotingContent />;
}

function UnifiedVotingContent() {
  const { sessionId = "" } = useParams();
  const [session, setSession] = useState<VoterUnifiedSession | null>(null);
  const [candidates, setCandidates] = useState<UnifiedCandidate[]>([]);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [stage, setStage] = useState<"vote" | "confirm" | "recorded">("vote");
  const [acceptedAt, setAcceptedAt] = useState<string>("");
  const [tab, setTab] = useState<"KING" | "QUEEN">("KING");
  const [entryMode, setEntryMode] = useState<"LIST" | "MANUAL">("LIST");
  const [privacyOn, setPrivacyOn] = useState(false);

  const [selectedKingId, setSelectedKingId] = useState<string>("");
  const [selectedQueenId, setSelectedQueenId] = useState<string>("");
  const [kingBibInput, setKingBibInput] = useState("");
  const [queenBibInput, setQueenBibInput] = useState("");
  const [selectedKingMajorId, setSelectedKingMajorId] = useState("");
  const [selectedQueenMajorId, setSelectedQueenMajorId] = useState("");
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      unifiedElectionApi.voterSessions(),
      unifiedElectionApi.voterCandidates(sessionId),
      unifiedElectionApi.voterParticipation(sessionId),
    ])
      .then(([allSessions, list, part]) => {
        if (!active) return;
        const found = allSessions.find((s) => s.id === sessionId) ?? null;
        setSession(found);
        setCandidates(list);
        setAlreadySubmitted(part.submitted);
        if (!found) setError("This voting session is no longer open.");
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load ballot");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

  const kings = useMemo(() => candidates.filter((c) => c.category === "KING"), [candidates]);
  const queens = useMemo(() => candidates.filter((c) => c.category === "QUEEN"), [candidates]);

  const majorGroups = useMemo(() => {
    const map = new Map<string, { majorId: string; majorName: string; kings: UnifiedCandidate[]; queens: UnifiedCandidate[] }>();
    for (const c of candidates) {
      const entry = map.get(c.majorId) ?? {
        majorId: c.majorId,
        majorName: c.majorName,
        kings: [],
        queens: [],
      };
      if (c.category === "KING") entry.kings.push(c);
      else entry.queens.push(c);
      map.set(c.majorId, entry);
    }
    return [...map.values()].sort((a, b) => a.majorName.localeCompare(b.majorName));
  }, [candidates]);

  const kingCandidate =
    entryMode === "MANUAL"
      ? matchByBib(kings, kingBibInput)
      : candidates.find((c) => c.contestantId === selectedKingId);
  const queenCandidate =
    entryMode === "MANUAL"
      ? matchByBib(queens, queenBibInput)
      : candidates.find((c) => c.contestantId === selectedQueenId);

  const isWhole = session?.electionMode === "WHOLE";
  const pageTitle = isWhole ? "The Whole King & Queen" : "Major King & Queen";

  function handleSelectMajor(category: "KING" | "QUEEN", majorId: string) {
    const group = majorGroups.find((g) => g.majorId === majorId);
    if (!group) return;
    if (category === "KING") {
      setSelectedKingMajorId(majorId);
      setSelectedKingId(group.kings.length === 1 ? group.kings[0].contestantId : "");
    } else {
      setSelectedQueenMajorId(majorId);
      setSelectedQueenId(group.queens.length === 1 ? group.queens[0].contestantId : "");
    }
    setError("");
  }

  function handleContinue() {
    setError("");
    if (entryMode === "MANUAL") {
      if (!kingCandidate) {
        setError("Enter a valid King contestant number from your major.");
        return;
      }
      if (!queenCandidate) {
        setError("Enter a valid Queen contestant number from your major.");
        return;
      }
    } else if (!kingCandidate || !queenCandidate) {
      setError("Select one King and one Queen candidate to review your ballot.");
      return;
    }
    setStage("confirm");
  }

  async function handleConfirmSubmit() {
    if (!kingCandidate || !queenCandidate || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const result = await unifiedElectionApi.submitBallot(
        sessionId,
        kingCandidate.contestantId,
        queenCandidate.contestantId,
      );
      setAcceptedAt(result.acceptedAt);
      setStage("recorded");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record ballot");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="st-voter-page">
        <div className="st-voter-shell">
          <p className="st-voter-sub" role="status" style={{ textAlign: "center", margin: "auto" }}>
            Loading your ballot…
          </p>
        </div>
      </div>
    );
  }

  if (alreadySubmitted && stage !== "recorded") {
    return (
      <div className="st-voter-page">
        <div className="st-voter-shell">
          <main className="st-voter-main">
            <article className="st-confirm-card" style={{ alignItems: "center", textAlign: "center" }}>
              <div className="st-recorded-emblem" aria-hidden="true">
                <IconCheck width={40} height={40} />
              </div>
              <h1 className="st-voter-display">Ballot Already Recorded</h1>
              <p className="st-voter-sub">
                You have already submitted one anonymous ballot for this voting session.
              </p>
              <Link className="st-btn-primary" to="/vote">Return to Home</Link>
            </article>
          </main>
        </div>
      </div>
    );
  }

  // Stage 2: Confirmation Modal Card
  if (stage === "confirm" && kingCandidate && queenCandidate) {
    return (
      <div className="st-voter-page">
        <div className="st-voter-shell">
          <main className="st-voter-main">
            <article className="st-confirm-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
              <div className="st-confirm-head">
                <div className="st-confirm-emblem" aria-hidden="true">
                  <IconHowToVote width={26} height={26} />
                </div>
                <div>
                  <h1 id="confirm-title" className="st-voter-display" style={{ fontSize: 24 }}>
                    Ready to Cast Your Vote?
                  </h1>
                  <p className="st-voter-sub">
                    Once submitted, your ballot is sealed and <strong style={{ color: "#0f172a" }}>cannot be changed</strong>.
                  </p>
                </div>
              </div>

              <div className="st-confirm-summary">
                <div className="st-summary-row">
                  <div className="st-candidate-row-left">
                    <div className="st-candidate-avatar is-king is-selected" aria-hidden="true">
                      <IconFaceKing width={24} height={24} />
                    </div>
                    <div className="st-candidate-text">
                      <span className="st-candidate-bib">King</span>
                      <span className="st-candidate-name">{kingCandidate.name}</span>
                    </div>
                  </div>
                  <span className="st-bib-pill is-king">#{kingCandidate.bibNumber.replace(/^#/, "")}</span>
                </div>

                <div className="st-summary-row">
                  <div className="st-candidate-row-left">
                    <div className="st-candidate-avatar is-queen is-selected" aria-hidden="true">
                      <IconFaceQueen width={24} height={24} />
                    </div>
                    <div className="st-candidate-text">
                      <span className="st-candidate-bib">Queen</span>
                      <span className="st-candidate-name">{queenCandidate.name}</span>
                    </div>
                  </div>
                  <span className="st-bib-pill is-queen">#{queenCandidate.bibNumber.replace(/^#/, "")}</span>
                </div>
              </div>

              {error && <p className="st-voter-error" role="alert">{error}</p>}

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <button
                  type="button"
                  className="st-btn-primary"
                  disabled={submitting}
                  onClick={() => void handleConfirmSubmit()}
                >
                  {submitting ? "Recording Vote…" : "Confirm & Cast Vote"}
                </button>
                <button
                  type="button"
                  className="st-btn-secondary"
                  disabled={submitting}
                  onClick={() => setStage("vote")}
                >
                  Edit
                </button>
              </div>
            </article>
          </main>

          <footer className="st-voter-footer">
            <span className="st-voter-assurance">
              <IconShieldLock width={15} height={15} />
              <span>Anonymous &amp; Separated Ballot</span>
            </span>
          </footer>
        </div>
      </div>
    );
  }

  // Stage 3: Vote Recorded (NO candidate choices shown!)
  if (stage === "recorded") {
    return (
      <div className="st-voter-page">
        <div className="st-voter-shell">
          <main className="st-voter-main">
            <article className="st-confirm-card" style={{ alignItems: "center", textAlign: "center" }}>
              <div className="st-recorded-emblem" aria-hidden="true">
                <IconCheck width={40} height={40} />
              </div>

              <div>
                <h1 className="st-voter-display">Vote Recorded</h1>
                <p className="st-voter-sub">
                  Your anonymous ballot has been stored and counted separately from your identity.
                  To protect your privacy, your candidate choices are not shown.
                </p>
              </div>

              <div className="st-recorded-meta">
                <div>
                  <span>Status</span>
                  <span className="st-status-chip is-open">
                    <span aria-hidden="true" />
                    Verified &amp; Sealed
                  </span>
                </div>
                <div>
                  <span>Timestamp</span>
                  <span className="cc-tabular">
                    {acceptedAt ? new Date(acceptedAt).toLocaleString() : new Date().toLocaleString()}
                  </span>
                </div>
              </div>

              <Link className="st-btn-primary" to="/vote">Return to Home</Link>
            </article>
          </main>

          <footer className="st-voter-footer">
            <span className="st-voter-assurance">
              <IconShieldLock width={15} height={15} />
              <span>Anonymous &amp; Separated Ballot</span>
            </span>
          </footer>
        </div>
      </div>
    );
  }

  // Stage 1: Active Voting Form (Major vs Whole)
  const activeMajorGroup = majorGroups.find(
    (g) => g.majorId === (tab === "KING" ? selectedKingMajorId : selectedQueenMajorId),
  );
  const activeMajorCandidates = activeMajorGroup
    ? tab === "KING"
      ? activeMajorGroup.kings
      : activeMajorGroup.queens
    : [];

  return (
    <div className="st-voter-page">
      <div className="st-voter-shell has-sticky-footer">
        <header className="st-voter-header">
          <div className="st-voter-topbar">
            <Link className="st-circle-btn" to="/vote" aria-label="Back to Voting Hub">
              <IconArrowBack width={20} height={20} />
            </Link>
            <h1 className="st-voter-nav-title">{pageTitle}</h1>
            <button
              type="button"
              className={`st-circle-btn${privacyOn ? " is-active" : ""}`}
              aria-label="Toggle privacy mode"
              aria-pressed={privacyOn}
              onClick={() => setPrivacyOn((p) => !p)}
            >
              {privacyOn ? <IconEyeOff width={20} height={20} /> : <IconEye width={20} height={20} />}
            </button>
          </div>

          {session && (
            <div className="st-gold-timer is-pill" aria-label="Session countdown">
              <span className="st-gold-timer-label">
                <IconTimer width={18} height={18} />
                <span>Time left:</span>
              </span>
              <span className="st-gold-timer-clock">{formatClock(session.deadlineAt, now)}</span>
            </div>
          )}

          {privacyOn && (
            <div className="st-privacy-banner" role="status">
              <IconEyeOff width={14} height={14} />
              <span>
                {isWhole ? "Privacy Mode On — Selection Masked" : "Privacy Mode On — Numbers Masked"}
              </span>
            </div>
          )}

          {!isWhole && (
            <div className="st-mode-toggle" role="group" aria-label="Voting input method">
              <button
                type="button"
                aria-pressed={entryMode === "LIST"}
                onClick={() => setEntryMode("LIST")}
              >
                Candidate List
              </button>
              <button
                type="button"
                aria-pressed={entryMode === "MANUAL"}
                onClick={() => setEntryMode("MANUAL")}
              >
                Enter Candidate No.
              </button>
            </div>
          )}

          {(isWhole || entryMode === "LIST") && (
            <div className="st-voter-tabs" role="tablist" aria-label="Candidate category">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "KING"}
                onClick={() => setTab("KING")}
              >
                {isWhole ? "Overall King" : "King"}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "QUEEN"}
                onClick={() => setTab("QUEEN")}
              >
                {isWhole ? "Overall Queen" : "Queen"}
              </button>
            </div>
          )}
        </header>

        <main className="st-voter-main is-top">
          {error && <p className="st-voter-error" role="alert">{error}</p>}

          {isWhole ? (
            <>
              <div className="st-section-head">
                <h2>{tab === "KING" ? "Select Major for Overall King" : "Select Major for Overall Queen"}</h2>
                <span>Tap 1 major</span>
              </div>

              <section className="st-candidate-list" aria-label="Majors">
                {majorGroups
                  .filter((g) => (tab === "KING" ? g.kings.length > 0 : g.queens.length > 0))
                  .map((g) => {
                    const selected =
                      !privacyOn &&
                      (tab === "KING"
                        ? selectedKingMajorId === g.majorId
                        : selectedQueenMajorId === g.majorId);
                    const pool = tab === "KING" ? g.kings : g.queens;
                    return (
                      <div key={g.majorId} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <button
                          type="button"
                          className={`st-major-select-card${selected ? " is-selected" : ""}`}
                          aria-pressed={selected}
                          onClick={() => handleSelectMajor(tab, g.majorId)}
                        >
                          <div>
                            <h3>{g.majorName}</h3>
                            <p>
                              {pool.length === 1 && !privacyOn
                                ? `#${pool[0].bibNumber.replace(/^#/, "")} · ${pool[0].name}`
                                : `${pool.length} candidate${pool.length === 1 ? "" : "s"}`}
                            </p>
                          </div>
                          <span
                            className={`st-radio-ring${selected ? " is-queen-sel" : ""}`}
                            aria-hidden="true"
                          >
                            {selected && <IconCheck width={13} height={13} />}
                          </span>
                        </button>

                        {selected && activeMajorCandidates.length > 1 && (
                          <div style={{ paddingLeft: 12 }} className="st-candidate-list">
                            {activeMajorCandidates.map((c) => {
                              const picked =
                                (tab === "KING" ? selectedKingId : selectedQueenId) === c.contestantId;
                              return (
                                <button
                                  type="button"
                                  key={c.contestantId}
                                  className="st-candidate-row"
                                  onClick={() =>
                                    tab === "KING"
                                      ? setSelectedKingId(c.contestantId)
                                      : setSelectedQueenId(c.contestantId)
                                  }
                                >
                                  <span className="st-candidate-name">
                                    #{c.bibNumber.replace(/^#/, "")} — {c.name}
                                  </span>
                                  <span
                                    className={`st-radio-ring${picked ? (tab === "KING" ? " is-king-sel" : " is-queen-sel") : ""}`}
                                    aria-hidden="true"
                                  >
                                    {picked && <IconCheck width={12} height={12} />}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </section>
            </>
          ) : entryMode === "MANUAL" ? (
            <>
              <article className="st-num-card">
                <div className="st-num-card-head">
                  <span className="st-num-icon" aria-hidden="true">
                    <CrownCrest width={18} height={18} />
                  </span>
                  <h2>King Candidate Number</h2>
                </div>
                <input
                  className="st-num-input"
                  type={privacyOn ? "password" : "text"}
                  inputMode="numeric"
                  placeholder="Enter No."
                  maxLength={10}
                  value={kingBibInput}
                  onChange={(e) => setKingBibInput(e.currentTarget.value)}
                />
                {kingBibInput.trim() && !privacyOn ? (
                  kingCandidate ? (
                    <p className="st-num-match">Matched: {kingCandidate.name} (#{kingCandidate.bibNumber.replace(/^#/, "")})</p>
                  ) : (
                    <p className="st-num-miss">No eligible King candidate matches this number.</p>
                  )
                ) : (
                  <p className="st-num-hint">Enter the contestant number only.</p>
                )}
              </article>

              <article className="st-num-card">
                <div className="st-num-card-head">
                  <span className="st-num-icon" aria-hidden="true">
                    <IconDiamond width={18} height={18} />
                  </span>
                  <h2>Queen Candidate Number</h2>
                </div>
                <input
                  className="st-num-input"
                  type={privacyOn ? "password" : "text"}
                  inputMode="numeric"
                  placeholder="Enter No."
                  maxLength={10}
                  value={queenBibInput}
                  onChange={(e) => setQueenBibInput(e.currentTarget.value)}
                />
                {queenBibInput.trim() && !privacyOn ? (
                  queenCandidate ? (
                    <p className="st-num-match">Matched: {queenCandidate.name} (#{queenCandidate.bibNumber.replace(/^#/, "")})</p>
                  ) : (
                    <p className="st-num-miss">No eligible Queen candidate matches this number.</p>
                  )
                ) : (
                  <p className="st-num-hint">Enter the contestant number only.</p>
                )}
              </article>
            </>
          ) : (
            <>
              <div className="st-section-head">
                <h2>{tab === "KING" ? "Select King Candidate" : "Select Queen Candidate"}</h2>
                <span>Tap 1 candidate</span>
              </div>

              <section className="st-candidate-list" role="radiogroup" aria-label={tab}>
                {(tab === "KING" ? kings : queens).map((c) => {
                  const isKing = tab === "KING";
                  const selected = (isKing ? selectedKingId : selectedQueenId) === c.contestantId;
                  return (
                    <button
                      type="button"
                      key={c.contestantId}
                      role="radio"
                      aria-checked={selected}
                      className="st-candidate-row"
                      onClick={() =>
                        isKing ? setSelectedKingId(c.contestantId) : setSelectedQueenId(c.contestantId)
                      }
                    >
                      <div className="st-candidate-row-left">
                        <div
                          className={`st-candidate-avatar ${isKing ? "is-king" : "is-queen"}${selected ? " is-selected" : ""}`}
                          aria-hidden="true"
                        >
                          {isKing ? <IconFaceKing width={24} height={24} /> : <IconFaceQueen width={24} height={24} />}
                        </div>
                        <div className="st-candidate-text">
                          <span
                            className={`st-candidate-bib${selected ? (isKing ? " is-king-sel" : " is-queen-sel") : ""}`}
                          >
                            {privacyOn ? "#••" : `#${c.bibNumber.replace(/^#/, "")}`}
                          </span>
                          <span className="st-candidate-name">{c.name}</span>
                        </div>
                      </div>
                      <span
                        className={`st-radio-ring${selected ? (isKing ? " is-king-sel" : " is-queen-sel") : ""}`}
                        aria-hidden="true"
                      >
                        {selected && <IconCheck width={12} height={12} />}
                      </span>
                    </button>
                  );
                })}
              </section>
            </>
          )}

          <div className="st-voter-assurance" style={{ justifyContent: "center", paddingTop: 8 }}>
            <IconLock width={15} height={15} />
            <span>Anonymous &amp; Separated Ballot</span>
          </div>
        </main>
      </div>

      <div className="st-sticky-footer">
        <div className="st-sticky-footer-inner">
          <button
            type="button"
            className="st-btn-primary"
            onClick={handleContinue}
          >
            {isWhole || entryMode === "MANUAL" ? "Review Ballot" : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}
