import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Timer,
  Vote,
} from "lucide-react";
import { PageTransition } from "../components/voter/PageTransition";
import {
  KingAvatarBadge,
  KingAvatarIcon,
  QueenAvatarBadge,
  QueenAvatarIcon,
} from "../components/voter/VoterEmblems";
import { fadeUpItem } from "../components/voter/motion";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  unifiedElectionApi,
  type UnifiedCandidate,
  type VoterUnifiedSession,
} from "../services/unified-election";

function formatClock(deadlineAt: string | null, now: number): string {
  if (!deadlineAt) return "--:--:--";
  const ms = Math.max(0, new Date(deadlineAt).getTime() - now);
  const secs = Math.ceil(ms / 1000);
  const h = String(Math.floor(secs / 3600)).padStart(2, "0");
  const m = String(Math.floor((secs / 60) % 60)).padStart(2, "0");
  const s = String(secs % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function formatVotingCodeInput(raw: string): string {
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);
  const parts: string[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    parts.push(cleaned.slice(i, i + 4));
  }
  return parts.join("-");
}

export function UnifiedVotingPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  return <UnifiedVotingContent />;
}

function UnifiedVotingContent() {
  const currentUser = getAuthenticatedUser();
  const isStudent = currentUser?.role === "STUDENT";
  const { sessionId = "" } = useParams();
  const [session, setSession] = useState<VoterUnifiedSession | null>(null);
  const [candidates, setCandidates] = useState<UnifiedCandidate[]>([]);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [stage, setStage] = useState<"vote" | "confirm" | "recorded">("vote");
  const [acceptedAt, setAcceptedAt] = useState("");
  const [showCodePrompt, setShowCodePrompt] = useState(false);
  const [votingCode, setVotingCode] = useState("");
  const [codeRejectedAsUsed, setCodeRejectedAsUsed] = useState(false);
  const [activeTab, setActiveTab] = useState<"KING" | "QUEEN">("KING");
  const [privacyHidden, setPrivacyHidden] = useState(false);

  const [selectedKingId, setSelectedKingId] = useState("");
  const [selectedQueenId, setSelectedQueenId] = useState("");
  const [selectedKingMajorId, setSelectedKingMajorId] = useState("");
  const [selectedQueenMajorId, setSelectedQueenMajorId] = useState("");
  const [now, setNow] = useState(Date.now);

  const autoSwitchTimerRef = useRef<number | null>(null);
  const votingCodeInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    return () => {
      if (autoSwitchTimerRef.current !== null) {
        window.clearTimeout(autoSwitchTimerRef.current);
      }
    };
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
        if (active) {
          setError(
            cause instanceof Error ? cause.message : "Could not load ballot.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionId]);

  const kings = useMemo(
    () => candidates.filter((c) => c.category === "KING"),
    [candidates],
  );
  const queens = useMemo(
    () => candidates.filter((c) => c.category === "QUEEN"),
    [candidates],
  );

  const majorGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        majorId: string;
        majorName: string;
        kings: UnifiedCandidate[];
        queens: UnifiedCandidate[];
      }
    >();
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
    return [...map.values()].sort((a, b) =>
      a.majorName.localeCompare(b.majorName),
    );
  }, [candidates]);

  const isWhole = session?.electionMode === "WHOLE";
  const isExpired = Boolean(
    session?.deadlineAt && new Date(session.deadlineAt).getTime() <= now,
  );
  const pageTitle =
    session?.eventName ||
    (isWhole ? "The Whole King & Queen" : "Major King & Queen");

  const kingCandidate = candidates.find((c) => c.contestantId === selectedKingId);
  const queenCandidate = candidates.find((c) => c.contestantId === selectedQueenId);

  const canContinue = Boolean(kingCandidate && queenCandidate);

  function clearPendingSwitch() {
    if (autoSwitchTimerRef.current !== null) {
      window.clearTimeout(autoSwitchTimerRef.current);
      autoSwitchTimerRef.current = null;
    }
  }

  function handleTabChange(tab: "KING" | "QUEEN") {
    clearPendingSwitch();
    setActiveTab(tab);
  }

  function handleSelectListCandidate(candidate: UnifiedCandidate) {
    setError("");
    if (candidate.category === "KING") {
      setSelectedKingId(candidate.contestantId);
      clearPendingSwitch();
      autoSwitchTimerRef.current = window.setTimeout(() => {
        setActiveTab("QUEEN");
      }, 300);
    } else {
      setSelectedQueenId(candidate.contestantId);
    }
  }

  function handleSelectMajor(category: "KING" | "QUEEN", majorId: string) {
    const group = majorGroups.find((g) => g.majorId === majorId);
    if (!group) return;
    setError("");
    if (category === "KING") {
      setSelectedKingMajorId(majorId);
      if (group.kings.length === 1) {
        setSelectedKingId(group.kings[0].contestantId);
        clearPendingSwitch();
        autoSwitchTimerRef.current = window.setTimeout(() => {
          setActiveTab("QUEEN");
        }, 300);
      } else {
        setSelectedKingId("");
      }
    } else {
      setSelectedQueenMajorId(majorId);
      setSelectedQueenId(
        group.queens.length === 1 ? group.queens[0].contestantId : "",
      );
    }
  }

  useEffect(() => {
    if (showCodePrompt) {
      votingCodeInputRef.current?.focus();
    }
  }, [showCodePrompt]);

  function handleContinueClick() {
    setError("");
    setCodeRejectedAsUsed(false);
    setShowCodePrompt(false);
    setVotingCode("");
    if (!kingCandidate || !queenCandidate) {
      setError("Select one King and one Queen candidate to review your ballot.");
      return;
    }
    setStage("confirm");
  }

  function handleConfirmButtonClick() {
    setError("");
    setCodeRejectedAsUsed(false);
    if (isStudent && !showCodePrompt) {
      setShowCodePrompt(true);
      return;
    }
    void handleConfirmSubmit();
  }

  async function handleConfirmSubmit() {
    if (!kingCandidate || !queenCandidate || submitting) return;
    if (isStudent && !votingCode.trim()) {
      setError("Please enter your assigned voting code.");
      votingCodeInputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError("");
    setCodeRejectedAsUsed(false);
    try {
      const result = await unifiedElectionApi.submitBallot(
        sessionId,
        kingCandidate.contestantId,
        queenCandidate.contestantId,
        isStudent ? votingCode.trim() : undefined,
      );
      setVotingCode("");
      setShowCodePrompt(false);
      setAcceptedAt(result.acceptedAt);
      setStage("recorded");
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Could not record ballot.";
      setError(message);
      if (/already (been used|voted|cast)/i.test(message)) {
        setCodeRejectedAsUsed(true);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF9F5] flex items-center justify-center px-5">
        <p role="status" className="text-sm font-medium text-[#64748B]">
          Loading your ballot…
        </p>
      </div>
    );
  }

  if (alreadySubmitted && stage !== "recorded") {
    return (
      <PageTransition>
        <div
          className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 py-10"
          style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
        >
          <main className="flex-1 flex items-center justify-center">
            <motion.section
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.05}
              className="w-full max-w-[400px] bg-white rounded-[24px] border border-[#E6EAF0] shadow-[0_12px_36px_rgba(15,23,42,0.05)] px-6 py-8 text-center"
            >
              <div className="w-16 h-16 rounded-full bg-[#DCFCE7] border border-[#86EFAC] flex items-center justify-center mx-auto text-[#15803D]">
                <CheckCircle2 className="w-8 h-8" strokeWidth={2.2} />
              </div>
              <h1
                className="mt-5 text-[26px] font-bold text-[#0F172A] tracking-tight"
                style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
              >
                Ballot Already Recorded
              </h1>
              <p className="mt-2 text-sm text-[#64748B] leading-relaxed">
                You have already submitted one anonymous ballot for this voting
                session.
              </p>
              <Link
                to="/vote"
                className="mt-6 w-full h-[50px] rounded-xl bg-[#0D1629] hover:bg-[#172542] text-white text-[15px] font-semibold inline-flex items-center justify-center transition-all"
              >
                Return to Voting Hub
              </Link>
            </motion.section>
          </main>
        </div>
      </PageTransition>
    );
  }

  if (isExpired && stage !== "recorded") {
    return (
      <PageTransition>
        <div
          className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 py-10"
          style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
        >
          <main className="flex-1 flex items-center justify-center">
            <motion.section
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.05}
              className="w-full max-w-[400px] bg-white rounded-[24px] border border-[#E6EAF0] shadow-[0_12px_36px_rgba(15,23,42,0.05)] px-6 py-8 text-center"
            >
              <div className="w-16 h-16 rounded-full bg-[#FDF4DC] border border-[#E6CA8A] flex items-center justify-center mx-auto text-[#6B4E16]">
                <Clock className="w-8 h-8" strokeWidth={2.2} />
              </div>
              <h1
                className="mt-5 text-[26px] font-bold text-[#0F172A] tracking-tight"
                style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
              >
                Voting Session Completed
              </h1>
              <p className="mt-2 text-sm text-[#64748B] leading-relaxed">
                The timer for{" "}
                <strong className="font-semibold text-[#0F172A]">
                  {pageTitle}
                </strong>{" "}
                has ended. Ballots are no longer accepted.
              </p>
              <Link
                to="/vote"
                className="mt-6 w-full h-[50px] rounded-xl bg-[#0D1629] hover:bg-[#172542] text-white text-[15px] font-semibold inline-flex items-center justify-center transition-all"
              >
                Return to Voting Hub
              </Link>
            </motion.section>
          </main>
        </div>
      </PageTransition>
    );
  }

  // Stage 2: Confirmation Card (VoteConfirmPage design from frontend)
  if (stage === "confirm" && kingCandidate && queenCandidate) {
    return (
      <PageTransition>
        <div
          className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
          style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
        >
          <main className="flex-1 flex items-center justify-center w-full">
            <motion.section
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-title"
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.05}
              className="w-full max-w-[390px] sm:max-w-[440px] bg-white rounded-[24px] border border-[#E6EAF0] shadow-[0_12px_36px_rgba(15,23,42,0.05)] px-5 sm:px-7 py-7 sm:py-8"
            >
              <div className="w-14 h-14 sm:w-[60px] sm:h-[60px] rounded-full bg-[#FAF0D7] border border-[#D4B87A] flex items-center justify-center mx-auto">
                <Vote className="w-6 h-6 text-[#5C4110]" strokeWidth={1.9} />
              </div>

              <div className="text-center mt-5">
                <h1
                  id="confirm-title"
                  className="text-[25px] sm:text-[28px] font-bold text-[#0F172A] tracking-tight leading-tight"
                  style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                >
                  Ready to Cast Your Vote?
                </h1>
                <p className="mt-2 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B] max-w-[300px] sm:max-w-[330px] mx-auto">
                  Once submitted, your ballot is sealed and{" "}
                  <strong className="font-semibold text-[#0F172A]">
                    cannot be changed
                  </strong>
                  .
                </p>
              </div>

              <div className="mt-6 rounded-[18px] bg-[#F8FAFC] border border-[#E6EAF0] p-3 space-y-2.5">
                <motion.div
                  variants={fadeUpItem}
                  initial="hidden"
                  animate="visible"
                  custom={0.12}
                  className="bg-white rounded-[14px] border border-[#E6EAF0] px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <KingAvatarBadge />
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-[#64748B] leading-tight">
                        King{isWhole ? ` • ${kingCandidate.majorName}` : ""}
                      </p>
                      <p className="text-[15px] sm:text-[15.5px] font-bold text-[#0F172A] truncate mt-0.5">
                        {kingCandidate.name}
                      </p>
                    </div>
                  </div>
                  <span className="px-3.5 py-1.5 rounded-full bg-[#EEF2FA] text-[#0F172A] text-[13px] font-bold tabular-nums shrink-0">
                    #{kingCandidate.bibNumber.replace(/^#/, "")}
                  </span>
                </motion.div>

                <motion.div
                  variants={fadeUpItem}
                  initial="hidden"
                  animate="visible"
                  custom={0.18}
                  className="bg-white rounded-[14px] border border-[#E6EAF0] px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <QueenAvatarBadge />
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-[#64748B] leading-tight">
                        Queen{isWhole ? ` • ${queenCandidate.majorName}` : ""}
                      </p>
                      <p className="text-[15px] sm:text-[15.5px] font-bold text-[#0F172A] truncate mt-0.5">
                        {queenCandidate.name}
                      </p>
                    </div>
                  </div>
                  <span className="px-3.5 py-1.5 rounded-full bg-[#FBF1DC] text-[#5C4110] text-[13px] font-bold tabular-nums shrink-0">
                    #{queenCandidate.bibNumber.replace(/^#/, "")}
                  </span>
                </motion.div>
              </div>

              {isStudent && showCodePrompt && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="mt-5 rounded-[18px] bg-[#FAF9F5] border border-[#D4B87A]/80 p-4"
                >
                  <label
                    htmlFor="student-voting-code"
                    className="flex items-center gap-2 text-[13px] font-bold text-[#0F172A] mb-2"
                  >
                    <KeyRound className="w-4 h-4 text-[#6B4E16] shrink-0" />
                    <span>Enter Your Voting Code</span>
                  </label>
                  <input
                    ref={votingCodeInputRef}
                    id="student-voting-code"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={14}
                    placeholder="XXXX-XXXX-XXXX"
                    value={votingCode}
                    disabled={submitting || codeRejectedAsUsed}
                    onChange={(e) => {
                      setVotingCode(formatVotingCodeInput(e.target.value));
                      if (error) setError("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleConfirmSubmit();
                      }
                    }}
                    className="w-full h-12 px-4 rounded-xl bg-white border border-[#CBD5E1] text-center font-mono text-[17px] font-bold tracking-[0.12em] text-[#0F172A] placeholder:text-[#94A3B8] placeholder:font-normal placeholder:tracking-normal focus:outline-none focus:border-[#0F172A] focus:ring-2 focus:ring-[#0F172A]/10 disabled:opacity-60 transition-all"
                  />
                  <p className="mt-2 text-[12px] leading-snug text-[#64748B]">
                    Enter the unique voting code assigned to your student
                    account. Each code can be used only once per voting event.
                  </p>
                </motion.div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mt-4 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
                >
                  {error}
                </div>
              )}

              <div className="mt-6 space-y-3">
                {codeRejectedAsUsed ? (
                  <Link
                    to="/vote"
                    className="w-full h-[50px] sm:h-[52px] rounded-xl bg-[#0D1629] hover:bg-[#172542] text-white text-[15px] font-semibold inline-flex items-center justify-center shadow-sm transition-all"
                  >
                    Return to Voting Hub
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      (isStudent && showCodePrompt && votingCode.trim().length === 0)
                    }
                    onClick={handleConfirmButtonClick}
                    className="w-full h-[50px] sm:h-[52px] rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[15px] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
                  >
                    {submitting
                      ? "Verifying & Recording Vote…"
                      : isStudent && showCodePrompt
                        ? "Verify & Submit Vote"
                        : "Confirm Vote"}
                  </button>
                )}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setShowCodePrompt(false);
                    setVotingCode("");
                    setError("");
                    setCodeRejectedAsUsed(false);
                    setStage("vote");
                  }}
                  className="w-full h-[50px] sm:h-[52px] rounded-xl bg-white hover:bg-[#F8FAFC] active:scale-[0.99] disabled:opacity-50 border border-[#E2E8F0] text-[#0F172A] text-[15px] font-semibold transition-all cursor-pointer"
                >
                  Edit
                </button>
              </div>
            </motion.section>
          </main>

          <footer className="pt-8 pb-1 flex items-center justify-center gap-1.5 text-[12px] text-[#64748B]">
            <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
            <span>Anonymous &amp; Separated Ballot</span>
          </footer>
        </div>
      </PageTransition>
    );
  }

  // Stage 3: Vote Recorded (No candidate choices shown for privacy)
  if (stage === "recorded") {
    return (
      <PageTransition>
        <div
          className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
          style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
        >
          <main className="flex-1 flex items-center justify-center w-full">
            <motion.section
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.05}
              className="w-full max-w-[400px] sm:max-w-[440px] bg-white rounded-[24px] border border-[#E6EAF0] shadow-[0_12px_36px_rgba(15,23,42,0.05)] px-6 sm:px-8 py-8 text-center"
            >
              <div className="w-16 h-16 rounded-full bg-[#DCFCE7] border border-[#86EFAC] flex items-center justify-center mx-auto text-[#15803D]">
                <CheckCircle2 className="w-8 h-8" strokeWidth={2.2} />
              </div>

              <h1
                className="mt-5 text-[28px] font-bold text-[#0F172A] tracking-tight"
                style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
              >
                Vote Recorded
              </h1>
              <p className="mt-2.5 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B]">
                Your anonymous ballot for{" "}
                <strong className="font-semibold text-[#0F172A]">
                  {pageTitle}
                </strong>{" "}
                has been stored and counted separately from your identity. To
                protect your privacy, your candidate choices are not shown.
              </p>

              <div className="mt-6 rounded-2xl bg-[#F8FAFC] border border-[#E6EAF0] p-4 space-y-2.5 text-left text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B] font-medium">Status</span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                    Verified &amp; Sealed
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B] font-medium">Timestamp</span>
                  <span className="font-semibold text-[#0F172A] tabular-nums">
                    {acceptedAt
                      ? new Date(acceptedAt).toLocaleString()
                      : new Date().toLocaleString()}
                  </span>
                </div>
              </div>

              <Link
                to="/vote"
                className="mt-6 w-full h-[50px] rounded-xl bg-[#0D1629] hover:bg-[#172542] text-white text-[15px] font-semibold inline-flex items-center justify-center transition-all shadow-sm"
              >
                Return to Voting Hub
              </Link>
            </motion.section>
          </main>

          <footer className="pt-8 pb-1 flex items-center justify-center gap-1.5 text-[12px] text-[#64748B]">
            <ShieldCheck className="w-4 h-4 shrink-0 text-[#64748B]" />
            <span>Anonymous &amp; Separated Ballot</span>
          </footer>
        </div>
      </PageTransition>
    );
  }

  // Stage 1: Active Voting Form (Candidate list & Whole major selection)
  const displayedCandidates = activeTab === "KING" ? kings : queens;
  const activeMajorGroup = majorGroups.find(
    (g) =>
      g.majorId ===
      (activeTab === "KING" ? selectedKingMajorId : selectedQueenMajorId),
  );
  const activeMajorCandidates = activeMajorGroup
    ? activeTab === "KING"
      ? activeMajorGroup.kings
      : activeMajorGroup.queens
    : [];

  return (
    <PageTransition>
      <div
        className="min-h-screen bg-[#FAF9F5] flex flex-col justify-between px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 pb-4"
        style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
      >
        <div className="w-full max-w-[420px] md:max-w-2xl mx-auto flex-1 flex flex-col">
          {/* Top Bar */}
          <header className="flex items-center justify-between gap-3">
            <Link
              to="/vote"
              aria-label="Back to Voting Hub"
              className="w-11 h-11 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center text-[#0F172A] hover:border-[#CBD5E1] active:scale-95 transition-all shrink-0"
            >
              <ArrowLeft className="w-[18px] h-[18px]" strokeWidth={2.2} />
            </Link>

            <h1 className="text-[18px] sm:text-[20px] font-bold text-[#0F172A] tracking-tight text-center truncate">
              {pageTitle}
            </h1>

            <button
              type="button"
              onClick={() => setPrivacyHidden((prev) => !prev)}
              aria-label={
                privacyHidden ? "Show ballot choices" : "Hide ballot choices"
              }
              aria-pressed={privacyHidden}
              title={
                privacyHidden
                  ? "Privacy mask on"
                  : "Hide selections from nearby eyes"
              }
              className={`w-11 h-11 rounded-full border shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center active:scale-95 transition-all shrink-0 cursor-pointer ${
                privacyHidden
                  ? "bg-[#0D1629] border-[#0D1629] text-[#C8A96A]"
                  : "bg-white border-[#E6EAF0] text-[#0F172A] hover:border-[#CBD5E1]"
              }`}
            >
              {privacyHidden ? (
                <EyeOff className="w-[18px] h-[18px]" strokeWidth={2} />
              ) : (
                <Eye className="w-[18px] h-[18px]" strokeWidth={2} />
              )}
            </button>
          </header>

          {/* Centered Countdown Pill */}
          {session && (
            <div className="mt-4 flex justify-center">
              <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#FDF4DC] border border-[#E6CA8A]">
                <Timer
                  className="w-4 h-4 text-[#6B4E16] shrink-0"
                  strokeWidth={2}
                />
                <span className="text-[13px] font-medium text-[#6B4E16]">
                  Time left:
                </span>
                <span className="text-[15px] font-bold text-[#4A340B] tabular-nums tracking-tight">
                  {formatClock(session.deadlineAt, now)}
                </span>
              </div>
            </div>
          )}

          {privacyHidden && (
            <div
              role="status"
              className="mt-3 mx-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0D1629] text-[#C8A96A] text-xs font-semibold"
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>Privacy Mode On — Selections Masked</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium"
            >
              {error}
            </div>
          )}

          {/* Segmented Control: King / Queen */}
          <div className="mt-5 p-1.5 rounded-2xl bg-[#F2F1EC] border border-[#E6EAF0] grid grid-cols-2 gap-1.5">
              {(["KING", "QUEEN"] as const).map((tab) => {
                const isActive = activeTab === tab;
                const isDone =
                  tab === "KING"
                    ? Boolean(selectedKingId)
                    : Boolean(selectedQueenId);

                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => handleTabChange(tab)}
                    className="relative py-3 rounded-xl text-[14px] font-semibold transition-colors focus:outline-none cursor-pointer"
                  >
                    {isActive && (
                      <motion.span
                        layoutId="activeBallotTab"
                        transition={{
                          type: "spring",
                          stiffness: 420,
                          damping: 34,
                        }}
                        className="absolute inset-0 rounded-xl bg-[#0D1629] shadow-sm"
                      />
                    )}
                    <span
                      className={`relative z-10 inline-flex items-center justify-center gap-1.5 ${
                        isActive
                          ? "text-white"
                          : "text-[#475569] hover:text-[#0F172A]"
                      }`}
                    >
                      {isWhole
                        ? tab === "KING"
                          ? "Overall King"
                          : "Overall Queen"
                        : tab === "KING"
                          ? "King"
                          : "Queen"}
                      {isDone && !isActive && !privacyHidden && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[#C5A059]" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

          {/* Ballot Body */}
          {isWhole ? (
            <>
              <div className="mt-6 mb-4 flex items-baseline justify-between gap-2">
                <h2 className="text-[16px] sm:text-[17px] font-bold text-[#0F172A]">
                  {activeTab === "KING"
                    ? "Select Major for Overall King"
                    : "Select Major for Overall Queen"}
                </h2>
                <span className="text-[12.5px] font-medium text-[#64748B]">
                  Tap 1 major
                </span>
              </div>

              <div className="flex-1">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeTab}
                    initial={{
                      opacity: 0,
                      x: activeTab === "QUEEN" ? 20 : -20,
                    }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: activeTab === "QUEEN" ? -20 : 20 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="space-y-3"
                  >
                    {majorGroups
                      .filter((g) =>
                        activeTab === "KING"
                          ? g.kings.length > 0
                          : g.queens.length > 0,
                      )
                      .map((g) => {
                        const isMajorSelected =
                          (activeTab === "KING"
                            ? selectedKingMajorId
                            : selectedQueenMajorId) === g.majorId;
                        const showSelected = isMajorSelected && !privacyHidden;
                        const pool = activeTab === "KING" ? g.kings : g.queens;

                        return (
                          <div key={g.majorId} className="space-y-2">
                            <button
                              type="button"
                              aria-pressed={isMajorSelected}
                              onClick={() =>
                                handleSelectMajor(activeTab, g.majorId)
                              }
                              className={`w-full flex items-center justify-between gap-3.5 px-4 py-4 rounded-2xl border text-left transition-all active:scale-[0.99] cursor-pointer ${
                                showSelected
                                  ? "bg-white border-[#C8A96A] shadow-[0_4px_18px_rgba(15,23,42,0.05)]"
                                  : "bg-white/80 border-[#E6EAF0] hover:bg-white"
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-[15.5px] font-bold text-[#0F172A]">
                                  {g.majorName}
                                </p>
                                <p
                                  className={`text-[13px] text-[#64748B] mt-0.5 ${
                                    privacyHidden ? "blur-[5px] select-none" : ""
                                  }`}
                                >
                                  {pool.length === 1
                                    ? `#${pool[0].bibNumber.replace(/^#/, "")} • ${pool[0].name}`
                                    : `${pool.length} candidates`}
                                </p>
                              </div>
                              <div
                                className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-all ${
                                  showSelected
                                    ? activeTab === "KING"
                                      ? "bg-[#0E172A] text-[#C8A96A]"
                                      : "bg-[#C5A059] text-[#0E172A]"
                                    : "border-[1.5px] border-[#CBD5E1] bg-transparent"
                                }`}
                              >
                                {showSelected && (
                                  <Check className="w-3.5 h-3.5" strokeWidth={3} />
                                )}
                              </div>
                            </button>

                            {isMajorSelected && activeMajorCandidates.length > 1 && (
                              <div className="pl-4 space-y-2">
                                {activeMajorCandidates.map((c) => {
                                  const picked =
                                    (activeTab === "KING"
                                      ? selectedKingId
                                      : selectedQueenId) === c.contestantId;
                                  const showPicked = picked && !privacyHidden;
                                  return (
                                    <button
                                      key={c.contestantId}
                                      type="button"
                                      onClick={() =>
                                        activeTab === "KING"
                                          ? setSelectedKingId(c.contestantId)
                                          : setSelectedQueenId(c.contestantId)
                                      }
                                      className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-all cursor-pointer ${
                                        showPicked
                                          ? "bg-white border-[#0E172A]"
                                          : "bg-[#F8FAFC] border-[#E6EAF0] hover:bg-white"
                                      }`}
                                    >
                                      <span
                                        className={`text-sm font-semibold text-[#0F172A] ${
                                          privacyHidden
                                            ? "blur-[5px] select-none"
                                            : ""
                                        }`}
                                      >
                                        #{c.bibNumber.replace(/^#/, "")} — {c.name}
                                      </span>
                                      <span
                                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                                          showPicked
                                            ? activeTab === "KING"
                                              ? "bg-[#0E172A] text-[#C8A96A]"
                                              : "bg-[#C5A059] text-[#0E172A]"
                                            : "border border-[#CBD5E1]"
                                        }`}
                                      >
                                        {showPicked && (
                                          <Check
                                            className="w-3 h-3"
                                            strokeWidth={3}
                                          />
                                        )}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </motion.div>
                </AnimatePresence>
              </div>
            </>
          ) : (
            <>
              <div className="mt-6 mb-4 flex items-baseline justify-between gap-2">
                <h2 className="text-[16px] sm:text-[17px] font-bold text-[#0F172A]">
                  {activeTab === "KING"
                    ? "Select King Candidate"
                    : "Select Queen Candidate"}
                </h2>
                <span className="text-[12.5px] font-medium text-[#64748B]">
                  Tap 1 candidate
                </span>
              </div>

              <div className="flex-1">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeTab}
                    initial={{
                      opacity: 0,
                      x: activeTab === "QUEEN" ? 20 : -20,
                    }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: activeTab === "QUEEN" ? -20 : 20 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4"
                  >
                    {displayedCandidates.map((candidate) => {
                      const isSelected =
                        activeTab === "KING"
                          ? selectedKingId === candidate.contestantId
                          : selectedQueenId === candidate.contestantId;
                      const showSelectedStyle = isSelected && !privacyHidden;

                      return (
                        <button
                          key={candidate.contestantId}
                          type="button"
                          onClick={() => handleSelectListCandidate(candidate)}
                          className={`w-full flex items-center justify-between gap-3.5 px-3 sm:px-4 py-3.5 rounded-2xl text-left transition-all active:scale-[0.99] cursor-pointer ${
                            showSelectedStyle
                              ? "bg-white/90 shadow-[0_4px_18px_rgba(15,23,42,0.05)] border border-[#E6EAF0]"
                              : "bg-transparent hover:bg-white/60 border border-transparent"
                          }`}
                        >
                          <div className="flex items-center gap-3.5 min-w-0">
                            <div
                              className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 transition-all ${
                                activeTab === "KING"
                                  ? showSelectedStyle
                                    ? "bg-[#0E172A] border-2 border-[#C8A96A] shadow-sm"
                                    : "bg-[#EEF2FA]"
                                  : showSelectedStyle
                                    ? "bg-[#C5A059] border-2 border-[#0E172A] shadow-sm"
                                    : "bg-[#FBF1DC]"
                              }`}
                            >
                              {activeTab === "KING" ? (
                                <KingAvatarIcon selected={showSelectedStyle} />
                              ) : (
                                <QueenAvatarIcon selected={showSelectedStyle} />
                              )}
                            </div>

                            <div className="min-w-0">
                              <p
                                className={`text-[12.5px] font-semibold leading-tight ${
                                  showSelectedStyle
                                    ? activeTab === "KING"
                                      ? "text-[#0F172A]"
                                      : "text-[#6B4E16]"
                                    : "text-[#64748B]"
                                }`}
                              >
                                {privacyHidden
                                  ? "#••"
                                  : `#${candidate.bibNumber.replace(/^#/, "")}`}
                              </p>
                              <p
                                className={`text-[15.5px] font-bold text-[#0F172A] truncate mt-0.5 transition-all ${
                                  privacyHidden ? "blur-[5px] select-none" : ""
                                }`}
                              >
                                {candidate.name}
                              </p>
                            </div>
                          </div>

                          <div
                            className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-all ${
                              showSelectedStyle
                                ? activeTab === "KING"
                                  ? "bg-[#0E172A] text-[#C8A96A]"
                                  : "bg-[#C5A059] text-[#0E172A]"
                                : "border-[1.5px] border-[#CBD5E1] bg-transparent"
                            }`}
                          >
                            {showSelectedStyle && (
                              <Check className="w-3.5 h-3.5" strokeWidth={3} />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </motion.div>
                </AnimatePresence>
              </div>
            </>
          )}
        </div>

        {/* Scrollable Footer */}
        <footer className="w-full max-w-[420px] md:max-w-2xl mx-auto pt-24 pb-1 flex items-center justify-center gap-1.5 text-[12px] leading-4 text-[#64748B]">
          <Lock className="w-3.5 h-3.5 shrink-0 text-[#64748B]" />
          <span>Anonymous &amp; Separated Ballot</span>
        </footer>

        {/* Fixed Continue Button */}
        <div className="fixed bottom-12 left-0 right-0 z-30 px-4 sm:px-6 lg:px-8 pointer-events-none">
          <div className="w-full max-w-[420px] md:max-w-2xl mx-auto">
            <button
              type="button"
              disabled={!canContinue}
              onClick={handleContinueClick}
              className={`pointer-events-auto w-full h-[54px] rounded-2xl text-[15.5px] font-semibold tracking-wide transition-all ${
                canContinue
                  ? "bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white shadow-[0_10px_25px_rgba(13,22,41,0.22)] cursor-pointer"
                  : "bg-[#8E95A0] text-white/95 shadow-[0_8px_20px_rgba(15,23,42,0.10)] cursor-not-allowed"
              }`}
            >
              {isWhole ? "Review Ballot" : "Continue"}
            </button>
          </div>
        </div>
      </div>
    </PageTransition>
  );
}
