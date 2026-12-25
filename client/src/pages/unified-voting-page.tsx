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
  Volume2,
  VolumeX,
  Vote,
} from "lucide-react";
import { PageTransition } from "../components/voter/PageTransition";
import { RoyalBackground } from "../components/voter/RoyalBackground";
import {
  KingAvatarBadge,
  KingAvatarIcon,
  QueenAvatarBadge,
  QueenAvatarIcon,
} from "../components/voter/VoterEmblems";
import { fadeUpItem } from "../components/voter/motion";
import { getCategoryTitles } from "../components/admin/result-utils";
import { getMajorBadgeColors, getMajorBadgeStyle } from "../lib/major-badge";
import {
  disposeAlertAudio,
  isAlertAudioUnlocked,
  playCountdownSirenStage,
  playSessionClosedTone,
  stopAllAlertAudio,
  unlockAlertAudio,
} from "../lib/red-alert-sound";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { subscribeRealtimeEvent } from "../realtime/socket";
import {
  unifiedElectionApi,
  type UnifiedCandidate,
  type VoterAlertConfig,
  type VoterUnifiedSession,
} from "../services/unified-election";
import "./live-leaderboard-alert.css";

const RED_ALERT_THRESHOLD_MS = 10_000;
const ALERT_SEGMENTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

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
  return (
    <RoyalBackground>
      <UnifiedVotingContent />
    </RoyalBackground>
  );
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
  const [alertConfig, setAlertConfig] = useState<VoterAlertConfig>({
    enabled: true,
    volume: 70,
    finalTenOnly: true,
  });
  const [localMuted, setLocalMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);

  const serverOffsetRef = useRef(0);
  const sawActiveRef = useRef(false);
  const lastSirenKeyRef = useRef<string | null>(null);
  const closedTonePlayedRef = useRef(false);
  const autoSwitchTimerRef = useRef<number | null>(null);
  const votingCodeInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const interval = window.setInterval(
      () => setNow(Date.now() + serverOffsetRef.current),
      200,
    );
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    return () => {
      disposeAlertAudio();
      if (autoSwitchTimerRef.current !== null) {
        window.clearTimeout(autoSwitchTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      unifiedElectionApi.voterSessionsWithMeta(),
      unifiedElectionApi.voterCandidates(sessionId),
      unifiedElectionApi.voterParticipation(sessionId),
    ])
      .then(([sessionPayload, list, part]) => {
        if (!active) return;
        if (sessionPayload.serverTime) {
          const parsed = Date.parse(sessionPayload.serverTime);
          if (Number.isFinite(parsed)) {
            serverOffsetRef.current = parsed - Date.now();
            setNow(Date.now() + serverOffsetRef.current);
          }
        }
        if (sessionPayload.alertConfig) {
          setAlertConfig(sessionPayload.alertConfig);
        }
        const found =
          sessionPayload.sessions.find((s) => s.id === sessionId) ?? null;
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

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeRealtimeEvent("election:updated", () => {
      void unifiedElectionApi
        .voterSessionsWithMeta()
        .then((sessionPayload) => {
          if (!active) return;
          if (sessionPayload.serverTime) {
            const parsed = Date.parse(sessionPayload.serverTime);
            if (Number.isFinite(parsed)) {
              serverOffsetRef.current = parsed - Date.now();
              setNow(Date.now() + serverOffsetRef.current);
            }
          }
          if (sessionPayload.alertConfig) {
            setAlertConfig(sessionPayload.alertConfig);
          }
          const found =
            sessionPayload.sessions.find((s) => s.id === sessionId) ?? null;
          if (found) {
            setSession(found);
          }
        })
        .catch(() => undefined);
    });
    return () => {
      active = false;
      unsubscribe();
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
  const mixedCandidates = useMemo(
    () =>
      [...candidates].sort(
        (a, b) =>
          a.bibNumber.localeCompare(b.bibNumber, undefined, { numeric: true }) ||
          a.category.localeCompare(b.category) ||
          a.name.localeCompare(b.name),
      ),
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
  const deadlineMs = session?.deadlineAt ? Date.parse(session.deadlineAt) : Number.NaN;
  const liveRemainingMs = Number.isFinite(deadlineMs)
    ? Math.max(0, deadlineMs - now)
    : Number.NaN;
  const remainingSeconds = Number.isFinite(liveRemainingMs)
    ? Math.ceil(liveRemainingMs / 1000)
    : 0;
  const isExpired = Boolean(
    session?.deadlineAt && Number.isFinite(deadlineMs) && liveRemainingMs <= 0,
  );
  const isRedAlert =
    !alreadySubmitted &&
    stage !== "recorded" &&
    Number.isFinite(liveRemainingMs) &&
    liveRemainingMs > 0 &&
    liveRemainingMs <= RED_ALERT_THRESHOLD_MS;
  const alertTier: "warn" | "high" | "critical" =
    remainingSeconds <= 2 ? "critical" : remainingSeconds <= 5 ? "high" : "warn";
  const alertStageLabel =
    remainingSeconds <= 2
      ? "Critical Emergency"
      : remainingSeconds <= 5
        ? "High Urgency"
        : "Emergency Warning";
  const soundEnabled = alertConfig.enabled && !localMuted;

  useEffect(() => {
    if (!soundEnabled) return;
    let cancelled = false;
    const handleGesture = () => {
      if (isAlertAudioUnlocked()) {
        if (!cancelled) setAudioUnlocked(true);
        return;
      }
      void unlockAlertAudio().then((ok) => {
        if (ok && !cancelled) setAudioUnlocked(true);
      });
    };
    window.addEventListener("pointerdown", handleGesture, { passive: true });
    window.addEventListener("keydown", handleGesture, { passive: true });
    return () => {
      cancelled = true;
      window.removeEventListener("pointerdown", handleGesture);
      window.removeEventListener("keydown", handleGesture);
    };
  }, [soundEnabled]);

  useEffect(() => {
    if (Number.isFinite(liveRemainingMs) && liveRemainingMs > 0 && !alreadySubmitted) {
      sawActiveRef.current = true;
      closedTonePlayedRef.current = false;
    }

    if (isRedAlert && soundEnabled && alertConfig.finalTenOnly && audioUnlocked) {
      const key = `${sessionId}:${remainingSeconds}`;
      if (lastSirenKeyRef.current !== key) {
        lastSirenKeyRef.current = key;
        playCountdownSirenStage(remainingSeconds, alertConfig.volume);
      }
    } else if (!isRedAlert || !soundEnabled) {
      stopAllAlertAudio();
      if (!isRedAlert) lastSirenKeyRef.current = null;
    }

    if (isExpired && sawActiveRef.current && stage !== "recorded") {
      stopAllAlertAudio();
      if (soundEnabled && audioUnlocked && !closedTonePlayedRef.current) {
        closedTonePlayedRef.current = true;
        playSessionClosedTone(alertConfig.volume);
      }
    }
  }, [
    alertConfig.finalTenOnly,
    alertConfig.volume,
    alreadySubmitted,
    audioUnlocked,
    isExpired,
    isRedAlert,
    liveRemainingMs,
    remainingSeconds,
    sessionId,
    soundEnabled,
    stage,
  ]);

  function handleSoundToggle() {
    if (!alertConfig.enabled) return;
    if (localMuted || !audioUnlocked) {
      setLocalMuted(false);
      void unlockAlertAudio().then((ok) => {
        if (ok) setAudioUnlocked(true);
      });
      return;
    }
    stopAllAlertAudio();
    setLocalMuted(true);
  }
  const titles = getCategoryTitles(session);
  const showKingTab = Boolean(titles.king);
  const showQueenTab = Boolean(titles.queen);
  const isSingleTitle = showKingTab !== showQueenTab;
  const singleTitleLabel = titles.king || titles.queen;
  const effectiveTab: "KING" | "QUEEN" = isSingleTitle
    ? showKingTab
      ? "KING"
      : "QUEEN"
    : activeTab;
  const pageTitle =
    session?.eventName ||
    (isWhole ? "The Whole King & Queen" : `Major ${titles.pair}`);

  const kingCandidate = candidates.find((c) => c.contestantId === selectedKingId);
  const queenCandidate = candidates.find((c) => c.contestantId === selectedQueenId);
  const singleCandidate = isSingleTitle ? (kingCandidate ?? queenCandidate) : undefined;
  const selectedSingleId = singleCandidate?.contestantId ?? "";

  const canContinue = isSingleTitle
    ? Boolean(singleCandidate)
    : (showKingTab ? Boolean(kingCandidate) : true) &&
      (showQueenTab ? Boolean(queenCandidate) : true);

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
    if (isSingleTitle) {
      if (candidate.category === "KING") {
        setSelectedKingId(candidate.contestantId);
        setSelectedQueenId("");
      } else {
        setSelectedQueenId(candidate.contestantId);
        setSelectedKingId("");
      }
      return;
    }
    if (candidate.category === "KING") {
      setSelectedKingId(candidate.contestantId);
      clearPendingSwitch();
      if (showQueenTab) {
        autoSwitchTimerRef.current = window.setTimeout(() => {
          setActiveTab("QUEEN");
        }, 300);
      }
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
        if (showQueenTab) {
          autoSwitchTimerRef.current = window.setTimeout(() => {
            setActiveTab("QUEEN");
          }, 300);
        }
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
    if (!canContinue) {
      setError(
        showKingTab && showQueenTab
          ? `Select one ${titles.king} and one ${titles.queen} candidate to review your ballot.`
          : `Select one ${titles.king || titles.queen} candidate to review your ballot.`,
      );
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
    if (!canContinue || submitting) return;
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
        isSingleTitle
          ? kingCandidate?.contestantId
          : showKingTab
            ? kingCandidate?.contestantId
            : undefined,
        isSingleTitle
          ? queenCandidate?.contestantId
          : showQueenTab
            ? queenCandidate?.contestantId
            : undefined,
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
      <div className="min-h-screen bg-transparent flex items-center justify-center px-5">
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
          className="min-h-screen bg-transparent flex flex-col justify-between px-4 sm:px-6 py-10"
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
          className="min-h-screen bg-transparent flex flex-col justify-between px-4 sm:px-6 py-10"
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
  if (stage === "confirm" && canContinue) {
    return (
      <PageTransition>
        <AnimatePresence>
          {isRedAlert && (
            <motion.div
              key="voter-ra-confirm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              aria-hidden="true"
            >
              <div className={`ra-vignette is-${alertTier}`} />
              <div className={`ra-edge-light is-left is-${alertTier}`} />
              <div className={`ra-edge-light is-right is-${alertTier}`} />
            </motion.div>
          )}
        </AnimatePresence>
        <div
          className="min-h-screen bg-transparent flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
          style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
        >
          <main className="flex-1 flex flex-col items-center justify-center w-full gap-4">
            {isRedAlert && (
              <div className={`ra-console is-${alertTier} w-full max-w-[440px]`} role="timer" aria-live="polite">
                <div className="ra-banner-row">
                  <span className="ra-alert-label">
                    <span className="ra-beacon-dot" aria-hidden="true" />
                    <span>CRITICAL VOTING ALERT</span>
                  </span>
                  <span className="ra-stage-tag">{alertStageLabel}</span>
                </div>
                <div className="ra-digit-stage" style={{ minHeight: 72 }}>
                  <motion.span
                    key={remainingSeconds}
                    className="ra-digit"
                    style={{ fontSize: "clamp(48px, 12vw, 68px)" }}
                    initial={{ scale: remainingSeconds <= 3 ? 1.24 : 1.12, opacity: 0.72 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.25 }}
                  >
                    {String(remainingSeconds).padStart(2, "0")}
                  </motion.span>
                  <span className="ra-unit">SEC</span>
                </div>
              </div>
            )}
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
                {isSingleTitle && singleCandidate && (
                  <motion.div
                    variants={fadeUpItem}
                    initial="hidden"
                    animate="visible"
                    custom={0.12}
                    className="bg-white rounded-[14px] border border-[#E6EAF0] px-3.5 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {singleCandidate.category === "KING" ? (
                        <KingAvatarBadge />
                      ) : (
                        <QueenAvatarBadge />
                      )}
                      <div className="min-w-0">
                        <p className="text-[12px] font-medium text-[#64748B] leading-tight flex items-center gap-1.5 flex-wrap">
                          <span>{singleTitleLabel}</span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              singleCandidate.category === "KING"
                                ? "bg-[#EEF2FA] text-[#0F172A]"
                                : "bg-[#FBF1DC] text-[#5C4110]"
                            }`}
                          >
                            {singleCandidate.category === "KING" ? "Boy" : "Girl"}
                          </span>
                        </p>
                        <p className="text-[15px] sm:text-[15.5px] font-bold text-[#0F172A] truncate mt-0.5">
                          {singleCandidate.name}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-3.5 py-1.5 rounded-full text-[13px] font-bold tabular-nums shrink-0 ${
                        singleCandidate.category === "KING"
                          ? "bg-[#EEF2FA] text-[#0F172A]"
                          : "bg-[#FBF1DC] text-[#5C4110]"
                      }`}
                    >
                      #{singleCandidate.bibNumber.replace(/^#/, "")}
                    </span>
                  </motion.div>
                )}

                {!isSingleTitle && showKingTab && kingCandidate && (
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
                        <p className="text-[12px] font-medium text-[#64748B] leading-tight flex items-center gap-1.5 flex-wrap">
                          <span>{titles.king}</span>
                          {isWhole && (
                            <span
                              className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold"
                              style={getMajorBadgeStyle(kingCandidate.majorBadgeStyle)}
                            >
                              {kingCandidate.majorName}
                            </span>
                          )}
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
                )}

                {!isSingleTitle && showQueenTab && queenCandidate && (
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
                        <p className="text-[12px] font-medium text-[#64748B] leading-tight flex items-center gap-1.5 flex-wrap">
                          <span>{titles.queen}</span>
                          {isWhole && (
                            <span
                              className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold"
                              style={getMajorBadgeStyle(queenCandidate.majorBadgeStyle)}
                            >
                              {queenCandidate.majorName}
                            </span>
                          )}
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
                )}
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
          className="min-h-screen bg-transparent flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-8 sm:py-12"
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
  const displayedCandidates = isSingleTitle
    ? mixedCandidates
    : effectiveTab === "KING"
      ? kings
      : queens;
  const activeMajorGroup = majorGroups.find(
    (g) =>
      g.majorId ===
      (effectiveTab === "KING" ? selectedKingMajorId : selectedQueenMajorId),
  );
  const activeMajorCandidates = activeMajorGroup
    ? effectiveTab === "KING"
      ? activeMajorGroup.kings
      : activeMajorGroup.queens
    : [];

  return (
    <PageTransition>
      <AnimatePresence>
        {isRedAlert && (
          <motion.div
            key="voter-ra-ambient"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            aria-hidden="true"
          >
            <div className={`ra-vignette is-${alertTier}`} />
            <div className={`ra-edge-light is-left is-${alertTier}`} />
            <div className={`ra-edge-light is-right is-${alertTier}`} />
          </motion.div>
        )}
      </AnimatePresence>
      <div
        className="min-h-screen bg-transparent flex flex-col justify-between px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 pb-4"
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

            <div className="flex items-center gap-2 shrink-0">
              {alertConfig.enabled && (
                <button
                  type="button"
                  onClick={handleSoundToggle}
                  aria-label={
                    localMuted || !audioUnlocked
                      ? "Enable emergency siren sound"
                      : "Mute emergency siren sound"
                  }
                  aria-pressed={soundEnabled && audioUnlocked}
                  title={
                    localMuted
                      ? "Alert sound muted"
                      : !audioUnlocked
                        ? "Tap to enable emergency alert siren"
                        : "Alert siren armed"
                  }
                  className={`w-11 h-11 rounded-full border shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center justify-center active:scale-95 transition-all shrink-0 cursor-pointer ${
                    soundEnabled && audioUnlocked && isRedAlert
                      ? "bg-[#991b1b] border-[#f87171] text-white"
                      : "bg-white border-[#E6EAF0] text-[#0F172A] hover:border-[#CBD5E1]"
                  }`}
                >
                  {soundEnabled && audioUnlocked ? (
                    <Volume2 className="w-[18px] h-[18px]" strokeWidth={2} />
                  ) : (
                    <VolumeX className="w-[18px] h-[18px]" strokeWidth={2} />
                  )}
                </button>
              )}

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
            </div>
          </header>

          {/* Centered Countdown Pill or Red Alert Console */}
          {session && !isRedAlert && (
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

          <AnimatePresence>
            {isRedAlert && (
              <motion.section
                key="voter-ra-console"
                className={`ra-console is-${alertTier} mt-4`}
                initial={{ opacity: 0, y: -10, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.985 }}
                role="timer"
                aria-live="polite"
                aria-label="Critical voting countdown alert"
              >
                <span className="ra-corner is-tl" aria-hidden="true" />
                <span className="ra-corner is-tr" aria-hidden="true" />
                <span className="ra-corner is-bl" aria-hidden="true" />
                <span className="ra-corner is-br" aria-hidden="true" />
                <div className="ra-banner-row">
                  <span className="ra-alert-label">
                    <span className="ra-beacon-dot" aria-hidden="true" />
                    <span>CRITICAL VOTING ALERT</span>
                  </span>
                  <span className="ra-stage-tag">{alertStageLabel}</span>
                </div>
                <div className="ra-digit-stage" style={{ minHeight: 74 }}>
                  {(remainingSeconds <= 3 || remainingSeconds === 5 || remainingSeconds === 10) && (
                    <span key={`vwave-${remainingSeconds}`} className="ra-shockwave" aria-hidden="true" />
                  )}
                  <motion.span
                    key={remainingSeconds}
                    className="ra-digit"
                    style={{ fontSize: "clamp(50px, 13vw, 76px)" }}
                    initial={{
                      scale: remainingSeconds <= 3 ? 1.26 : remainingSeconds === 5 ? 1.16 : 1.1,
                      opacity: 0.72,
                    }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.26 }}
                  >
                    {String(remainingSeconds).padStart(2, "0")}
                  </motion.span>
                  <span className="ra-unit">SEC</span>
                </div>
                <div className="ra-segments" aria-hidden="true">
                  {ALERT_SEGMENTS.map((seg) => (
                    <span
                      key={seg}
                      className={`ra-segment${seg <= remainingSeconds ? " is-lit" : ""}`}
                    />
                  ))}
                </div>
              </motion.section>
            )}
          </AnimatePresence>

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

          {/* Segmented Control: shows 1 column when only 1 title is configured */}
          <div
            className={`mt-5 p-1.5 rounded-2xl bg-[#F2F1EC] border border-[#E6EAF0] grid gap-1.5 ${
              isSingleTitle ? "grid-cols-1" : "grid-cols-2"
            }`}
          >
              {(["KING", "QUEEN"] as const)
                .filter((tab) => (tab === "KING" ? showKingTab : showQueenTab))
                .map((tab) => {
                  const isActive = effectiveTab === tab;
                  const isDone = isSingleTitle
                    ? Boolean(selectedSingleId)
                    : tab === "KING"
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
                            ? titles.king
                            : titles.queen}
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
                    className="grid grid-cols-1 md:grid-cols-2 gap-3.5"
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
                        const badgeMeta = getMajorBadgeColors(pool[0]?.majorBadgeStyle);
                        const accentColor =
                          badgeMeta.color === "white"
                            ? "#0f172a"
                            : badgeMeta.color === "yellow"
                              ? "#ca8a04"
                              : badgeMeta.background;
                        const stripeColor =
                          badgeMeta.color === "white"
                            ? "#0f172a"
                            : badgeMeta.color === "yellow"
                              ? "#eab308"
                              : badgeMeta.background;

                        return (
                          <div key={g.majorId} className="space-y-2">
                            <button
                              type="button"
                              aria-pressed={isMajorSelected}
                              onClick={() =>
                                handleSelectMajor(activeTab, g.majorId)
                              }
                              style={
                                showSelected
                                  ? {
                                      borderColor: accentColor,
                                      boxShadow: `0 8px 24px -6px ${accentColor}30`,
                                    }
                                  : undefined
                              }
                              className={`group relative w-full overflow-hidden flex items-center justify-between gap-3 pl-5 pr-4 py-4 rounded-[20px] border text-left transition-all duration-150 active:scale-[0.985] cursor-pointer ${
                                showSelected
                                  ? "bg-white border-[1.5px]"
                                  : "bg-white border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.03)] hover:border-[#CBD5E1] hover:shadow-[0_6px_18px_rgba(15,23,42,0.06)]"
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-3 bottom-3 w-[4px] rounded-r-full transition-opacity"
                                style={{
                                  backgroundColor: stripeColor,
                                  opacity: showSelected ? 1 : 0.72,
                                }}
                              />

                              <div className="flex items-center gap-3.5 min-w-0">
                                <span
                                  className="min-w-[64px] h-11 px-3 rounded-xl inline-flex items-center justify-center text-[13px] font-bold tracking-wide shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                                  style={getMajorBadgeStyle(pool[0]?.majorBadgeStyle)}
                                >
                                  {g.majorName}
                                </span>

                                <div className="min-w-0">
                                  {pool.length === 1 ? (
                                    <>
                                      <p
                                        className={`text-[16px] font-bold text-[#0F172A] leading-snug truncate transition-all ${
                                          privacyHidden ? "blur-[6px] select-none" : ""
                                        }`}
                                      >
                                        {pool[0].name}
                                      </p>
                                      <div className="mt-1 flex items-center gap-1.5">
                                        <span
                                          className={`inline-flex items-center px-2 py-0.5 rounded-md bg-[#F1F5F9] text-[12px] font-semibold text-[#475569] tabular-nums leading-4 ${
                                            privacyHidden ? "blur-[4px] select-none" : ""
                                          }`}
                                        >
                                          {privacyHidden
                                            ? "#••"
                                            : `#${pool[0].bibNumber.replace(/^#/, "")}`}
                                        </span>
                                      </div>
                                    </>
                                  ) : (
                                    <>
                                      <p className="text-[15.5px] font-bold text-[#0F172A] leading-snug">
                                        {pool.length} candidates
                                      </p>
                                      <p className="mt-0.5 text-[12px] font-medium text-[#64748B]">
                                        Tap to choose
                                      </p>
                                    </>
                                  )}
                                </div>
                              </div>

                              <div
                                className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-all duration-150 ${
                                  showSelected
                                    ? activeTab === "KING"
                                      ? "bg-[#0E172A] text-[#C8A96A] scale-105 shadow-sm"
                                      : "bg-[#C5A059] text-[#0E172A] scale-105 shadow-sm"
                                    : "border-[1.75px] border-[#CBD5E1] bg-[#F8FAFC] group-hover:border-[#94A3B8]"
                                }`}
                              >
                                {showSelected && (
                                  <Check className="w-4 h-4" strokeWidth={2.8} />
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
                  {isSingleTitle
                    ? `Select ${singleTitleLabel} Candidate`
                    : effectiveTab === "KING"
                      ? `Select ${titles.king} Candidate`
                      : `Select ${titles.queen} Candidate`}
                </h2>
                <span className="text-[12.5px] font-medium text-[#64748B]">
                  Tap 1 candidate
                </span>
              </div>

              <div className="flex-1">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={effectiveTab}
                    initial={{
                      opacity: 0,
                      x: effectiveTab === "QUEEN" ? 20 : -20,
                    }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: effectiveTab === "QUEEN" ? -20 : 20 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4"
                  >
                    {displayedCandidates.map((candidate) => {
                      const cardCategory = isSingleTitle
                        ? candidate.category
                        : effectiveTab;
                      const isSelected = isSingleTitle
                        ? selectedSingleId === candidate.contestantId
                        : effectiveTab === "KING"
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
                                cardCategory === "KING"
                                  ? showSelectedStyle
                                    ? "bg-[#0E172A] border-2 border-[#C8A96A] shadow-sm"
                                    : "bg-[#EEF2FA]"
                                  : showSelectedStyle
                                    ? "bg-[#C5A059] border-2 border-[#0E172A] shadow-sm"
                                    : "bg-[#FBF1DC]"
                              }`}
                            >
                              {cardCategory === "KING" ? (
                                <KingAvatarIcon selected={showSelectedStyle} />
                              ) : (
                                <QueenAvatarIcon selected={showSelectedStyle} />
                              )}
                            </div>

                            <div className="min-w-0">
                              <p
                                className={`text-[12.5px] font-semibold leading-tight flex items-center gap-1.5 ${
                                  showSelectedStyle
                                    ? cardCategory === "KING"
                                      ? "text-[#0F172A]"
                                      : "text-[#6B4E16]"
                                    : "text-[#64748B]"
                                }`}
                              >
                                <span>
                                  {privacyHidden
                                    ? "#••"
                                    : `#${candidate.bibNumber.replace(/^#/, "")}`}
                                </span>
                                {isSingleTitle && (
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                                      cardCategory === "KING"
                                        ? "bg-[#EEF2FA] text-[#0F172A]"
                                        : "bg-[#FBF1DC] text-[#5C4110]"
                                    }`}
                                  >
                                    {cardCategory === "KING" ? "Boy" : "Girl"}
                                  </span>
                                )}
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
                                ? cardCategory === "KING"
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

        {/* Scroll Spacer so last card clears the fixed bottom dock */}
        <div className="h-36 shrink-0" aria-hidden="true" />

        {/* Fixed Bottom Ballot Dock */}
        <div className="fixed bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-[#FAF9F5] via-[#FAF9F5]/95 to-transparent pt-8 pb-4 px-4 sm:px-6 lg:px-8 pointer-events-none">
          <div className="w-full max-w-[420px] md:max-w-2xl mx-auto space-y-2.5">
            {isWhole && !privacyHidden && (kingCandidate || queenCandidate) && (
              <div className="pointer-events-auto flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/90 border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] text-[12px]">
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      kingCandidate ? "bg-[#0E172A]" : "bg-[#CBD5E1]"
                    }`}
                  />
                  <span className="font-semibold text-[#64748B]">King:</span>
                  <strong className="text-[#0F172A] truncate">
                    {kingCandidate
                      ? `${kingCandidate.majorName} #${kingCandidate.bibNumber.replace(/^#/, "")}`
                      : "Pending"}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      queenCandidate ? "bg-[#C5A059]" : "bg-[#CBD5E1]"
                    }`}
                  />
                  <span className="font-semibold text-[#64748B]">Queen:</span>
                  <strong className="text-[#0F172A] truncate">
                    {queenCandidate
                      ? `${queenCandidate.majorName} #${queenCandidate.bibNumber.replace(/^#/, "")}`
                      : "Pending"}
                  </strong>
                </span>
              </div>
            )}
            <button
              type="button"
              disabled={!canContinue}
              onClick={handleContinueClick}
              className={`pointer-events-auto w-full h-[54px] rounded-2xl text-[15.5px] font-semibold tracking-wide transition-all ${
                canContinue
                  ? "bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white shadow-[0_10px_25px_rgba(13,22,41,0.22)] cursor-pointer"
                  : "bg-[#94A3B8] text-white/95 shadow-[0_4px_14px_rgba(15,23,42,0.08)] cursor-not-allowed"
              }`}
            >
              {isWhole ? "Review Ballot" : "Continue"}
            </button>
            <div className="flex items-center justify-center gap-1.5 text-[11.5px] leading-4 text-[#64748B]">
              <Lock className="w-3.5 h-3.5 shrink-0 text-[#64748B]" />
              <span>Anonymous &amp; Separated Ballot</span>
            </div>
          </div>
        </div>
      </div>
    </PageTransition>
  );
}
