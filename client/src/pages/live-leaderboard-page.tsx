import { useEffect, useId, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { AnimatePresence, motion } from "framer-motion";
import { Columns2, Rows3, ShieldCheck, Volume2, VolumeX } from "lucide-react";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import { getCategoryTitles } from "../components/admin/result-utils";
import { getMajorBadgeStyle } from "../lib/major-badge";
import { CustomSelect } from "../components/ui/CustomSelect";
import {
  disposeAlertAudio,
  isAlertAudioUnlocked,
  playCountdownSirenStage,
  playSessionClosedTone,
  stopAllAlertAudio,
  unlockAlertAudio,
} from "../lib/red-alert-sound";
import { smoothEase } from "../components/motion/motion-constants";
import {
  CrownCrest,
  IconEye,
  IconEyeOff,
  IconTimer,
  IconZoomOut,
} from "../components/icons/StitchIcons";
import { useRealtimeConnected } from "../realtime/socket";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import { useGetDashboardQuery, useGetSystemSettingsQuery } from "../store/api";
import type { DashboardCategory } from "../types/dashboard";
import "../components/admin/admin.css";
import "./live-leaderboard-alert.css";

const RED_ALERT_THRESHOLD_MS = 10_000;
const ALERT_SEGMENTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

type AlertTier = "warn" | "high" | "critical";

function getAlertTier(secondsRemaining: number): AlertTier {
  if (secondsRemaining <= 2) return "critical";
  if (secondsRemaining <= 5) return "high";
  return "warn";
}

function getAlertStageLabel(secondsRemaining: number): string {
  if (secondsRemaining <= 2) return "Critical Emergency";
  if (secondsRemaining <= 5) return "High Urgency";
  return "Emergency Warning";
}

function CrownHatSvg({ category }: { category: "KING" | "QUEEN" }) {
  const uid = useId();
  const gradId = `${uid}-${category === "KING" ? "king" : "queen"}`;
  return (
    <svg
      className="lb-crown-hat"
      viewBox="0 0 36 28"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFF4CC" />
          <stop offset="45%" stopColor="#E4B854" />
          <stop offset="100%" stopColor="#A97B24" />
        </linearGradient>
      </defs>
      {category === "KING" ? (
        <>
          {/* Imperial 3-point King crown with cross finial */}
          <path
            d="M4 21L2.5 10.5L10.5 15L18 6.5L25.5 15L33.5 10.5L32 21C25 23.8 11 23.8 4 21Z"
            fill={`url(#${gradId})`}
            stroke="#7A5612"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <rect x="4" y="20.5" width="28" height="4.2" rx="2.1" fill={`url(#${gradId})`} stroke="#7A5612" strokeWidth="1.1" />
          <circle cx="2.5" cy="9.5" r="2" fill="#FFF2BF" stroke="#8C6418" strokeWidth="0.9" />
          <circle cx="33.5" cy="9.5" r="2" fill="#FFF2BF" stroke="#8C6418" strokeWidth="0.9" />
          <path d="M18 1.5V6.2M15.8 3.6H20.2" stroke="#D9A840" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="18" cy="22.6" r="1.4" fill="#1D4ED8" />
          <circle cx="11" cy="22.6" r="1.1" fill="#FEF3C7" />
          <circle cx="25" cy="22.6" r="1.1" fill="#FEF3C7" />
        </>
      ) : (
        <>
          {/* Graceful 5-point Queen tiara-crown with pearl tips & gems */}
          <path
            d="M4.5 21L3 13L9.5 16L12.5 9.5L18 14L23.5 9.5L26.5 16L33 13L31.5 21C25 23.5 11 23.5 4.5 21Z"
            fill={`url(#${gradId})`}
            stroke="#7A5612"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
          <path
            d="M12.5 11.5C15 6.8 21 6.8 23.5 11.5"
            stroke="#FFF4CC"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <rect x="4.5" y="20.5" width="27" height="3.8" rx="1.9" fill={`url(#${gradId})`} stroke="#7A5612" strokeWidth="1.05" />
          <circle cx="3" cy="12" r="1.7" fill="#FFFDF5" stroke="#9A7220" strokeWidth="0.8" />
          <circle cx="12.5" cy="8.4" r="1.8" fill="#FFFDF5" stroke="#9A7220" strokeWidth="0.8" />
          <circle cx="18" cy="5.5" r="2.2" fill="#FFFDF5" stroke="#9A7220" strokeWidth="0.85" />
          <circle cx="23.5" cy="8.4" r="1.8" fill="#FFFDF5" stroke="#9A7220" strokeWidth="0.8" />
          <circle cx="33" cy="12" r="1.7" fill="#FFFDF5" stroke="#9A7220" strokeWidth="0.8" />
          <circle cx="18" cy="17.8" r="1.6" fill="#E11D48" />
          <circle cx="11.2" cy="22.4" r="1" fill="#FFF7D6" />
          <circle cx="24.8" cy="22.4" r="1" fill="#FFF7D6" />
        </>
      )}
    </svg>
  );
}

function TopOneCrownBadge({
  category,
  label,
  compact = false,
}: {
  category: "KING" | "QUEEN";
  label: string;
  compact?: boolean;
}) {
  return (
    <span
      className={`lb-crown-badge ${category === "KING" ? "is-king" : "is-queen"}${compact ? " is-compact" : ""}`}
    >
      <CrownHatSvg category={category} />
      <span>{label}</span>
    </span>
  );
}

function formatClock(
  deadlineAt: string | null,
  status: string,
  remainingMs: number | null,
  now: number,
) {
  const ms =
    status === "RUNNING" && deadlineAt
      ? Math.max(0, new Date(deadlineAt).getTime() - now)
      : status === "PAUSED"
        ? remainingMs ?? 0
        : 0;
  const secs = Math.ceil(ms / 1000);
  return `${String(Math.floor(secs / 3600)).padStart(2, "0")}:${String(
    Math.floor((secs / 60) % 60),
  ).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
}

function rowStyle(rank: number | null, category: "KING" | "QUEEN"): { bg: string; color: string; pillBg: string; pillColor: string } {
  if (rank === 1 && category === "KING") {
    return { bg: "#10b981", color: "#002113", pillBg: "#0f172a", pillColor: "#ffffff" };
  }
  if (rank === 1 && category === "QUEEN") {
    return { bg: "#beffdb", color: "#005236", pillBg: "#10b981", pillColor: "#002113" };
  }
  if (rank === 2) {
    return category === "KING"
      ? { bg: "rgba(15, 23, 42, 0.16)", color: "#0f172a", pillBg: "#0f172a", pillColor: "#ffffff" }
      : { bg: "rgba(200, 169, 106, 0.36)", color: "#1b1c1a", pillBg: "#c8a96a", pillColor: "#1b1c1a" };
  }
  if (rank === 3) {
    return category === "KING"
      ? { bg: "rgba(15, 23, 42, 0.09)", color: "#334155", pillBg: "rgba(15,23,42,0.88)", pillColor: "#ffffff" }
      : { bg: "rgba(200, 169, 106, 0.22)", color: "#402d00", pillBg: "rgba(200,169,106,0.9)", pillColor: "#1b1c1a" };
  }
  if (rank === 4) {
    return category === "KING"
      ? { bg: "rgba(15, 23, 42, 0.05)", color: "#475569", pillBg: "rgba(15,23,42,0.78)", pillColor: "#ffffff" }
      : { bg: "rgba(200, 169, 106, 0.11)", color: "#475569", pillBg: "rgba(200,169,106,0.78)", pillColor: "#1b1c1a" };
  }
  return category === "KING"
    ? { bg: "#ffffff", color: "#5f6e84", pillBg: "rgba(15,23,42,0.7)", pillColor: "#ffffff" }
    : { bg: "#ffffff", color: "#5f6e84", pillBg: "rgba(200,169,106,0.7)", pillColor: "#1b1c1a" };
}

export function LiveLeaderboardPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <LiveLeaderboardContent />;
}

function LiveLeaderboardContent() {
  const [layoutMode, setLayoutMode] = useState<"ONE" | "TWO">("ONE");
  const [category, setCategory] = useState<"" | DashboardCategory>("");
  const [majorId, setMajorId] = useState("");
  const [page, setPage] = useState(1);
  const [kingPage, setKingPage] = useState(1);
  const [queenPage, setQueenPage] = useState(1);
  const [blurOverride, setBlurOverride] = useState<boolean | null>(null);
  const [clockNow, setClockNow] = useState(Date.now);
  const [localMuted, setLocalMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [closedInfo, setClosedInfo] = useState<{ sessionId: string; closedAtLabel: string } | null>(null);
  const [dismissedClosedId, setDismissedClosedId] = useState("");

  const serverOffsetRef = useRef(0);
  const sawRunningSessionIdRef = useRef<string | null>(null);
  const lastBeepKeyRef = useRef<string | null>(null);
  const refetchedZeroForRef = useRef<string | null>(null);
  const closedTonePlayedForRef = useRef<string | null>(null);

  const realtimeConnected = useRealtimeConnected();

  const { data: settings } = useGetSystemSettingsQuery();
  const {
    data,
    isLoading: loading,
    error: queryError,
    refetch: refetchDashboard,
  } = useGetDashboardQuery(layoutMode === "ONE" && category ? { category } : undefined, {
    // WebSocket pushes trigger instant invalidation; only poll when disconnected.
    pollingInterval: realtimeConnected ? 0 : 15_000,
  });

  const blurVotes = blurOverride ?? Boolean(settings?.privacyBlurDefault);
  const globalSoundEnabled = settings?.redAlertSoundEnabled ?? true;
  const alertVolume = settings?.redAlertVolume ?? 70;
  const finalTenOnly = settings?.redAlertFinalTenOnly ?? true;
  const soundEnabled = globalSoundEnabled && !localMuted;
  const error =
    queryError && "message" in queryError && typeof queryError.message === "string"
      ? queryError.message
      : queryError
        ? "Could not load leaderboard"
        : "";

  const majors = data?.votesByMajor ?? [];
  const rows = (data?.leaderboard ?? []).filter((r) => !majorId || r.majorId === majorId);
  const session = data?.selectedSession;
  const titles = getCategoryTitles(session);
  const isWholeEvent = session?.electionMode === "WHOLE";
  const canSplitTwoColumns = Boolean(titles.king && titles.queen);
  const isTwoColumn = layoutMode === "TWO" && canSplitTwoColumns;
  const sessionId = session?.id ?? null;
  const sessionStatus = session?.status ?? null;
  const sessionDeadlineAt = session?.deadlineAt ?? null;
  const serverTime = data?.serverTime;

  const deadlineMs = sessionDeadlineAt ? Date.parse(sessionDeadlineAt) : Number.NaN;
  const liveRemainingMs =
    sessionStatus === "RUNNING" && Number.isFinite(deadlineMs)
      ? Math.max(0, deadlineMs - clockNow)
      : sessionStatus === "PAUSED"
        ? session?.remainingMs ?? 0
        : 0;
  const remainingSeconds = Math.ceil(liveRemainingMs / 1000);
  const isRedAlert =
    sessionStatus === "RUNNING" &&
    Number.isFinite(deadlineMs) &&
    liveRemainingMs > 0 &&
    liveRemainingMs <= RED_ALERT_THRESHOLD_MS;
  const alertTier = getAlertTier(remainingSeconds);
  const showClosedOverlay = Boolean(
    sessionId &&
      closedInfo?.sessionId === sessionId &&
      dismissedClosedId !== sessionId &&
      (sessionStatus === "COMPLETED" || (sessionStatus === "RUNNING" && liveRemainingMs === 0)),
  );

  // Align local clock with authoritative serverTime returned by the dashboard payload.
  useEffect(() => {
    if (!serverTime) return;
    const parsed = Date.parse(serverTime);
    if (!Number.isFinite(parsed)) return;
    serverOffsetRef.current = parsed - Date.now();
    const syncTimer = window.setTimeout(() => {
      setClockNow(Date.now() + serverOffsetRef.current);
    }, 0);
    return () => window.clearTimeout(syncTimer);
  }, [serverTime]);

  // Tick faster while a session is running so the 10-second alert triggers accurately.
  useEffect(() => {
    const intervalMs = sessionStatus === "RUNNING" ? 200 : 1000;
    const tick = window.setInterval(() => {
      setClockNow(Date.now() + serverOffsetRef.current);
    }, intervalMs);
    return () => window.clearInterval(tick);
  }, [sessionStatus]);

  // Unlock Web Audio only after an explicit user interaction to honor autoplay policies.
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

  // Release all timers/audio nodes when leaving the leaderboard page.
  useEffect(() => {
    return () => {
      disposeAlertAudio();
    };
  }, []);

  // Coordinate alert audio pulses, zero-second shutdown, and closed overlay transitions.
  useEffect(() => {
    let cleanupTimer: number | undefined;

    if (sessionId && sessionStatus === "RUNNING" && liveRemainingMs > 0) {
      sawRunningSessionIdRef.current = sessionId;
      if (refetchedZeroForRef.current === sessionId) {
        refetchedZeroForRef.current = null;
      }
      if (closedTonePlayedForRef.current === sessionId) {
        closedTonePlayedForRef.current = null;
      }
      cleanupTimer = window.setTimeout(() => {
        setClosedInfo((prev) => (prev?.sessionId === sessionId ? null : prev));
        setDismissedClosedId((prev) => (prev === sessionId ? "" : prev));
      }, 0);
    }

    if (isRedAlert && soundEnabled && finalTenOnly && audioUnlocked && sessionId) {
      const beepKey = `${sessionId}:${remainingSeconds}`;
      if (lastBeepKeyRef.current !== beepKey) {
        lastBeepKeyRef.current = beepKey;
        playCountdownSirenStage(remainingSeconds, alertVolume);
      }
    } else if (!isRedAlert || !soundEnabled || !finalTenOnly) {
      if (!isRedAlert || !soundEnabled) {
        stopAllAlertAudio();
      }
      if (!isRedAlert) {
        lastBeepKeyRef.current = null;
      }
    }

    const reachedClosed =
      Boolean(sessionId) &&
      sessionId === sawRunningSessionIdRef.current &&
      ((sessionStatus === "RUNNING" && Number.isFinite(deadlineMs) && liveRemainingMs === 0) ||
        sessionStatus === "COMPLETED");

    if (reachedClosed && sessionId) {
      stopAllAlertAudio();
      if (soundEnabled && audioUnlocked && closedTonePlayedForRef.current !== sessionId) {
        closedTonePlayedForRef.current = sessionId;
        playSessionClosedTone(alertVolume);
      }
      if (sessionStatus === "RUNNING" && refetchedZeroForRef.current !== sessionId) {
        refetchedZeroForRef.current = sessionId;
        void refetchDashboard();
      }
      const closedLabel = new Date(clockNow).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const prevTimer = cleanupTimer;
      cleanupTimer = window.setTimeout(() => {
        if (prevTimer !== undefined) window.clearTimeout(prevTimer);
        setClosedInfo((prev) =>
          prev?.sessionId === sessionId ? prev : { sessionId, closedAtLabel: closedLabel },
        );
      }, 0);
    }

    return () => {
      if (cleanupTimer !== undefined) window.clearTimeout(cleanupTimer);
    };
  }, [
    alertVolume,
    audioUnlocked,
    clockNow,
    deadlineMs,
    finalTenOnly,
    isRedAlert,
    liveRemainingMs,
    refetchDashboard,
    remainingSeconds,
    sessionId,
    sessionStatus,
    soundEnabled,
  ]);

  const handleSoundButtonClick = () => {
    if (!globalSoundEnabled) return;
    if (localMuted || !audioUnlocked) {
      setLocalMuted(false);
      void unlockAlertAudio().then((ok) => {
        if (ok) setAudioUnlocked(true);
      });
      return;
    }
    stopAllAlertAudio();
    setLocalMuted(true);
  };

  const shellClass = isRedAlert ? `ra-shell is-alert is-${alertTier}` : "ra-shell";

  return (
    <div className={shellClass}>
      <AnimatePresence>
        {isRedAlert && (
          <motion.div
            key="ra-ambient"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: smoothEase }}
            aria-hidden="true"
          >
            <div className={`ra-vignette is-${alertTier}`} />
            <div className={`ra-edge-light is-left is-${alertTier}`} />
            <div className={`ra-edge-light is-right is-${alertTier}`} />
          </motion.div>
        )}
      </AnimatePresence>

      <header
        className={isRedAlert ? "ra-header-alert" : undefined}
        style={{ position: "sticky", top: 0, zIndex: 20, background: "#0f172a", color: "#ffffff", padding: "12px clamp(16px, 4vw, 64px)", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 14, borderBottom: "1px solid #e2e8f0" }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ display: "grid", placeItems: "center", width: 40, height: 40, borderRadius: "9999px", background: "#ffefd5", color: "#402d00", border: "1px solid #c8a96a" }} aria-hidden="true">
            <CrownCrest width={20} height={20} />
          </span>
          <div>
            <strong style={{ display: "block", fontSize: 18, fontFamily: '"Playfair Display", Georgia, serif' }}>
              Live Candidate Leaderboard
            </strong>
            <small style={{ color: "#cbd5e1", fontSize: 12 }}>
              {session ? `${session.eventName} • ${session.name}` : "2026 University Gala • Full-Screen Standings"}
            </small>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <span className="cc-live-pill" role="status">
            <span className="cc-live-dot" aria-hidden="true" />
            <span>
              {realtimeConnected
                ? session?.status === "RUNNING"
                  ? "Realtime Live"
                  : "Realtime Connected"
                : session?.status === "RUNNING"
                  ? "System Live (Polling)"
                  : "Standings View"}
            </span>
          </span>

          <button
            className={`ra-sound-btn${soundEnabled && audioUnlocked && isRedAlert ? " is-armed" : ""}`}
            disabled={!globalSoundEnabled}
            onClick={handleSoundButtonClick}
            style={!globalSoundEnabled ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
            title={
              !globalSoundEnabled
                ? "Alert sound is disabled in System Settings"
                : localMuted
                  ? "Enable red alert countdown sound"
                  : !audioUnlocked
                    ? "Click to enable red alert countdown sound"
                    : "Mute red alert countdown sound"
            }
            type="button"
          >
            {soundEnabled && audioUnlocked ? <Volume2 width={17} height={17} /> : <VolumeX width={17} height={17} />}
            <span>
              {!globalSoundEnabled
                ? "Alert Sound Off"
                : localMuted
                  ? "Sound Off"
                  : !audioUnlocked
                    ? "Enable Sound"
                    : "Sound On"}
            </span>
          </button>

          <button
            onClick={() => setBlurOverride(!blurVotes)}
            aria-pressed={blurVotes}
            style={{
              display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, padding: "0 16px",
              borderRadius: 12, cursor: "pointer", fontSize: 13, fontWeight: 600,
              background: blurVotes ? "#ffefd5" : "#ffffff",
              color: blurVotes ? "#402d00" : "#0f172a",
              border: blurVotes ? "1px solid #c8a96a" : "1px solid #e2e8f0",
            }}
            type="button"
          >
            {blurVotes ? <IconEye width={18} height={18} /> : <IconEyeOff width={18} height={18} />}
            <span>{blurVotes ? "Show Live Results" : "Hide/Blur Live Results"}</span>
          </button>

          <Link
            style={{
              display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, padding: "0 18px",
              borderRadius: 12, background: "#c8a96a", color: "#1b1c1a", fontSize: 13, fontWeight: 700,
            }}
            to="/admin/dashboard"
          >
            <IconZoomOut width={18} height={18} />
            <span>Zoom Out</span>
          </Link>
        </div>
      </header>

      <main style={{ flex: 1, width: "100%", padding: "24px clamp(16px, 4vw, 64px) 24px", display: "flex", flexDirection: "column", gap: 18 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 20 }}>
            <div>
              <h1 style={{ margin: 0, fontFamily: '"Playfair Display", Georgia, serif', fontSize: "clamp(26px, 3vw, 36px)", fontWeight: 700, lineHeight: 1.15 }}>
                Live Candidate Leaderboard
              </h1>
              <p style={{ margin: "4px 0 0", color: "#5f6e84", fontSize: 16 }}>
                Top {titles.pair} candidates across participating departments
              </p>
            </div>

            {!isRedAlert && session && (session.status === "RUNNING" || session.status === "PAUSED") && (
              <div
                style={{
                  display: "inline-flex", alignItems: "center", gap: 10, padding: "10px 18px",
                  borderRadius: 16, background: "#ffefd5", color: "#402d00", border: "1px solid #c8a96a",
                }}
                aria-label="Voting session countdown timer"
              >
                <IconTimer width={22} height={22} />
                <span style={{ fontSize: 13, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                  {session.status === "PAUSED" ? "Paused" : "Closes in"}
                </span>
                <span style={{ fontFamily: '"Roboto", sans-serif', fontSize: 22, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                  {formatClock(session.deadlineAt, session.status, session.remainingMs, clockNow)}
                </span>
              </div>
            )}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            {canSplitTwoColumns && (
              <div
                role="group"
                aria-label="Column layout view"
                style={{ display: "inline-flex", padding: 4, borderRadius: 12, background: "#faf8f5", border: "1px solid #e2e8f0" }}
              >
                {(
                  [
                    { key: "ONE", label: "1 Col", Icon: Rows3 },
                    { key: "TWO", label: "2 Col", Icon: Columns2 },
                  ] as const
                ).map(({ key, label, Icon }) => {
                  const active = layoutMode === key;
                  return (
                    <button
                      key={key}
                      aria-pressed={active}
                      onClick={() => {
                        setLayoutMode(key);
                        if (key === "TWO") {
                          setCategory("");
                          setKingPage(1);
                          setQueenPage(1);
                        } else {
                          setPage(1);
                        }
                      }}
                      style={{
                        position: "relative",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        minHeight: 40,
                        padding: "0 14px",
                        borderRadius: 8,
                        border: 0,
                        cursor: "pointer",
                        fontSize: 13,
                        fontWeight: 600,
                        background: "transparent",
                        color: active ? "#ffffff" : "#5f6e84",
                      }}
                      title={key === "ONE" ? "Mixed single-column table" : `Split ${titles.king} & ${titles.queen} tables`}
                      type="button"
                    >
                      {active && (
                        <motion.span
                          layoutId="leaderboard-layout-pill"
                          transition={{ duration: 0.22, ease: smoothEase }}
                          style={{
                            position: "absolute",
                            inset: 0,
                            borderRadius: 8,
                            background: "#0f172a",
                            zIndex: 0,
                          }}
                        />
                      )}
                      <Icon width={15} height={15} style={{ position: "relative", zIndex: 1 }} aria-hidden="true" />
                      <span style={{ position: "relative", zIndex: 1 }}>{label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {!isTwoColumn && (
              <div role="tablist" aria-label="Category filter" style={{ display: "inline-flex", padding: 4, borderRadius: 12, background: "#faf8f5", border: "1px solid #e2e8f0" }}>
                {(["", "KING", "QUEEN"] as const)
                  .filter((cat) =>
                    cat === "KING" ? Boolean(titles.king) : cat === "QUEEN" ? Boolean(titles.queen) : true,
                  )
                  .map((cat) => (
                  <button
                    key={cat || "ALL"}
                    role="tab"
                    aria-selected={category === cat}
                    onClick={() => {
                      setCategory(cat);
                      setPage(1);
                    }}
                    style={{
                      position: "relative",
                      minHeight: 40, padding: "0 18px", borderRadius: 8, border: 0, cursor: "pointer",
                      fontSize: 13, fontWeight: 600,
                      background: "transparent",
                      color: category === cat ? "#ffffff" : "#5f6e84",
                    }}
                    type="button"
                  >
                    {category === cat && (
                      <motion.span
                        layoutId="leaderboard-category-pill"
                        transition={{ duration: 0.22, ease: smoothEase }}
                        style={{
                          position: "absolute",
                          inset: 0,
                          borderRadius: 8,
                          background: "#0f172a",
                          zIndex: 0,
                        }}
                      />
                    )}
                    <span style={{ position: "relative", zIndex: 1 }}>
                      {cat === "" ? "All" : cat === "KING" ? titles.king : titles.queen}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <CustomSelect
              aria-label="Filter by major"
              block={false}
              menuMinWidth={200}
              onChange={(nextMajorId) => {
                setMajorId(nextMajorId);
                setPage(1);
                setKingPage(1);
                setQueenPage(1);
              }}
              style={{
                height: 48,
                minHeight: 48,
                padding: "0 12px 0 14px",
                borderRadius: 12,
                border: "1px solid #e2e8f0",
                backgroundColor: "#faf8f5",
                fontSize: 13,
                fontWeight: 600,
                color: "#0f172a",
              }}
              value={majorId}
              options={[
                { value: "", label: "Major: All" },
                ...majors.map((m) => ({
                  value: m.majorId,
                  label: m.majorName,
                })),
              ]}
            />
          </div>
        </div>

        <AnimatePresence>
          {isRedAlert && (
            <motion.section
              key="ra-console"
              aria-label="Critical voting countdown alert"
              className={`ra-console is-${alertTier}`}
              initial={{ opacity: 0, y: -12, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.985 }}
              transition={{ duration: 0.26, ease: smoothEase }}
              role="timer"
              aria-live="polite"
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
                <span className="ra-stage-tag">{getAlertStageLabel(remainingSeconds)}</span>
              </div>

              <div className="ra-digit-stage">
                {(remainingSeconds <= 3 || remainingSeconds === 5 || remainingSeconds === 10) && (
                  <span key={`wave-${remainingSeconds}`} className="ra-shockwave" aria-hidden="true" />
                )}
                <motion.span
                  key={remainingSeconds}
                  className="ra-digit"
                  initial={{
                    scale: remainingSeconds <= 3 ? 1.28 : remainingSeconds === 5 ? 1.18 : 1.12,
                    opacity: 0.72,
                  }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.28, ease: smoothEase }}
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

        {loading ? (
          <LoadingState>Loading live standings…</LoadingState>
        ) : error ? (
          <ErrorState>{error}</ErrorState>
        ) : rows.length === 0 ? (
          <EmptyState>No candidates match the selected leaderboard filters.</EmptyState>
        ) : isTwoColumn ? (
          <div className="lb-split-grid">
            {(
              [
                {
                  cat: "KING" as const,
                  title: titles.king,
                  items: rows.filter((r) => r.category === "KING"),
                  currentPage: kingPage,
                  setCurrentPage: setKingPage,
                },
                {
                  cat: "QUEEN" as const,
                  title: titles.queen,
                  items: rows.filter((r) => r.category === "QUEEN"),
                  currentPage: queenPage,
                  setCurrentPage: setQueenPage,
                },
              ]
            ).map(({ cat, title, items, currentPage, setCurrentPage }) => {
              const paged = paginateRows(items, currentPage, TABLE_PAGE_SIZE);
              const colSpan = isWholeEvent ? 5 : 4;
              return (
                <section key={cat} className="lb-split-col" aria-label={`${title} leaderboard`}>
                  <div className={`lb-split-card ra-table-frame${isRedAlert ? " is-alert" : ""}`}>
                    <div className={`lb-split-head ${cat === "KING" ? "is-king" : "is-queen"}`}>
                      <h2 className="lb-split-title">{title}</h2>
                      <span className="lb-split-count">
                        {items.length} {items.length === 1 ? "candidate" : "candidates"}
                      </span>
                    </div>
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
                        <thead>
                          <tr style={{ background: "#f2f0ed", borderBottom: "2px solid #cbd5e1" }}>
                            <th style={{ padding: "12px 14px", fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>Rank</th>
                            <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>No.</th>
                            <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 700 }}>Candidate Name</th>
                            {isWholeEvent && (
                              <th style={{ padding: "12px 12px", fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>Major</th>
                            )}
                            <th style={{ padding: "12px 14px", fontSize: 14, fontWeight: 700, textAlign: "right", whiteSpace: "nowrap" }}>Votes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {paged.items.length === 0 ? (
                            <tr>
                              <td colSpan={colSpan} style={{ padding: "28px 16px", textAlign: "center", color: "#64748b", fontSize: 14 }}>
                                No {title} candidates match the selected filters.
                              </td>
                            </tr>
                          ) : (
                            paged.items.map((row) => {
                              const st = rowStyle(row.rank, row.category);
                              const blurStyle = blurVotes ? { filter: "blur(7px)", userSelect: "none" as const } : undefined;
                              return (
                                <motion.tr
                                  key={row.id}
                                  layout="position"
                                  initial={{ opacity: 0, y: 6 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  transition={{ duration: 0.2, ease: smoothEase }}
                                  style={{ background: st.bg, color: st.color, borderBottom: "1px solid #e2e8f0" }}
                                >
                                  <td style={{ padding: row.rank === 1 ? "20px 14px 14px" : "14px", fontFamily: '"Roboto", sans-serif', fontSize: 17, fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                                    {row.rank === 1 ? (
                                      <TopOneCrownBadge category={row.category} label="#1" compact />
                                    ) : row.rank !== null ? (
                                      `#${row.rank}`
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                  <td style={{ padding: "14px 12px", fontFamily: '"Roboto", sans-serif', fontSize: 17, fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", ...blurStyle }}>
                                    #{row.bibNumber.replace(/^#/, "")}
                                  </td>
                                  <td style={{ padding: "14px 12px", fontFamily: '"Playfair Display", Georgia, serif', fontSize: 17, fontWeight: 700 }}>
                                    {row.name}
                                  </td>
                                  {isWholeEvent && (
                                    <td style={{ padding: "14px 12px", whiteSpace: "nowrap", ...blurStyle }}>
                                      <span
                                        style={{
                                          display: "inline-flex",
                                          alignItems: "center",
                                          padding: "3px 12px",
                                          borderRadius: 9999,
                                          fontSize: 13,
                                          fontWeight: 700,
                                          ...getMajorBadgeStyle(row.majorBadgeStyle),
                                        }}
                                      >
                                        {row.majorName}
                                      </span>
                                    </td>
                                  )}
                                  <td style={{ padding: "14px", textAlign: "right", fontFamily: '"Roboto", sans-serif', fontSize: 17, fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                                    {row.votes.toLocaleString()}
                                  </td>
                                </motion.tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <TablePagination
                    page={paged.page}
                    total={paged.total}
                    onPageChange={setCurrentPage}
                    label={`${title} leaderboard pagination`}
                  />
                </section>
              );
            })}
          </div>
        ) : (() => {
          const pagedRows = paginateRows(rows, page, TABLE_PAGE_SIZE);
          return (
          <>
          <div className={`lb-split-card ra-table-frame${isRedAlert ? " is-alert" : ""}`}>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", minWidth: isWholeEvent ? 680 : 580 }}>
                <thead>
                  <tr style={{ background: "#f2f0ed", borderBottom: "2px solid #cbd5e1" }}>
                    <th style={{ padding: "14px 18px", fontSize: 16, fontWeight: 700 }}>Rank</th>
                    <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Candidate No.</th>
                    <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Candidate Name</th>
                    <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Title</th>
                    {isWholeEvent && (
                      <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Major</th>
                    )}
                    <th style={{ padding: "14px 18px", fontSize: 16, fontWeight: 700, textAlign: "right" }}>Votes</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.items.map((row) => {
                    const st = rowStyle(row.rank, row.category);
                    const rowTitle = row.category === "KING" ? titles.king : titles.queen;
                    const blurStyle = blurVotes ? { filter: "blur(7px)", userSelect: "none" as const } : undefined;
                    return (
                      <motion.tr
                        key={row.id}
                        layout="position"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, ease: smoothEase }}
                        style={{ background: st.bg, color: st.color, borderBottom: "1px solid #e2e8f0" }}
                      >
                        <td style={{ padding: "16px 18px", fontFamily: '"Roboto", sans-serif', fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                          {row.rank !== null ? `#${row.rank}` : "—"}
                        </td>
                        <td style={{ padding: "16px", fontFamily: '"Roboto", sans-serif', fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums", ...blurStyle }}>
                          {rowTitle ? `${rowTitle} #${row.bibNumber.replace(/^#/, "")}` : `#${row.bibNumber.replace(/^#/, "")}`}
                        </td>
                        <td style={{ padding: "16px", fontFamily: '"Playfair Display", Georgia, serif', fontSize: 20, fontWeight: 700 }}>
                          {row.name}
                        </td>
                        <td style={{ padding: row.rank === 1 ? "22px 16px 16px" : "16px" }}>
                          {row.rank === 1 && rowTitle ? (
                            <TopOneCrownBadge category={row.category} label={rowTitle} />
                          ) : null}
                        </td>
                        {isWholeEvent && (
                          <td style={{ padding: "16px", fontSize: 18, fontWeight: 600, ...blurStyle }}>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                padding: "4px 14px",
                                borderRadius: 9999,
                                fontSize: 14,
                                fontWeight: 700,
                                ...getMajorBadgeStyle(row.majorBadgeStyle),
                              }}
                            >
                              {row.majorName}
                            </span>
                          </td>
                        )}
                        <td style={{ padding: "16px 18px", textAlign: "right", fontFamily: '"Roboto", sans-serif', fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                          {row.votes.toLocaleString()}
                        </td>
                      </motion.tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <TablePagination
            page={pagedRows.page}
            total={pagedRows.total}
            onPageChange={setPage}
            label="Live leaderboard pagination"
          />
          </>
          );
        })()}
      </main>

      <AnimatePresence>
        {showClosedOverlay && session && closedInfo && (
          <motion.div
            key="ra-closed"
            aria-modal="true"
            className="ra-closed-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-labelledby="ra-closed-title"
            transition={{ duration: 0.28, ease: smoothEase }}
          >
            <motion.div
              className="ra-closed-card"
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.3, ease: smoothEase }}
            >
              <span className="ra-closed-badge">
                <ShieldCheck width={15} height={15} aria-hidden="true" />
                <span>Ballot Locked • Server Verified</span>
              </span>
              <h2 className="ra-closed-title" id="ra-closed-title">
                VOTING SESSION CLOSED
              </h2>
              <p className="ra-closed-sub">
                {session.eventName} ({session.name}) officially closed at {closedInfo.closedAtLabel}. No additional ballots can be accepted after the server deadline.
              </p>
              <div className="ra-closed-actions">
                <button
                  onClick={() => setDismissedClosedId(session.id)}
                  style={{
                    minHeight: 46,
                    padding: "0 22px",
                    borderRadius: 12,
                    border: "1px solid #c8a96a",
                    background: "#c8a96a",
                    color: "#1b1c1a",
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                  type="button"
                >
                  View Final Results
                </button>
                <Link
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    minHeight: 46,
                    padding: "0 22px",
                    borderRadius: 12,
                    border: "1px solid rgba(255, 255, 255, 0.24)",
                    background: "rgba(255, 255, 255, 0.08)",
                    color: "#f8fafc",
                    fontSize: 14,
                    fontWeight: 600,
                    textDecoration: "none",
                  }}
                  to="/admin/dashboard"
                >
                  Back to Dashboard
                </Link>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
