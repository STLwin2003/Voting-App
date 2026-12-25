import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { AnimatePresence, motion } from "framer-motion";
import {
  Award,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  ShieldCheck,
  Timer,
  User,
  X,
} from "lucide-react";
import { PageTransition } from "../components/voter/PageTransition";
import { RoyalBackground } from "../components/voter/RoyalBackground";
import { fadeUpItem } from "../components/voter/motion";
import { getCategoryTitles } from "../components/admin/result-utils";
import { getMajorBadgeColors, getMajorBadgeStyle } from "../lib/major-badge";
import { useRealtimeConnected } from "../realtime/socket";
import {
  getAccessToken,
  getAuthenticatedUser,
  logoutSession,
} from "../services/auth";
import { useGetActiveMajorsQuery, useGetVoterHubQuery } from "../store/api";

function getRemainingSeconds(deadlineAt: string | null, now: number): number {
  if (!deadlineAt) return 0;
  return Math.max(0, Math.ceil((new Date(deadlineAt).getTime() - now) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hours = String(Math.floor(safe / 3600)).padStart(2, "0");
  const minutes = String(Math.floor((safe % 3600) / 60)).padStart(2, "0");
  const seconds = String(safe % 60).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

export function VotingHubPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  return <VotingHubContent />;
}

function VotingHubContent() {
  const navigate = useNavigate();
  const user = getAuthenticatedUser();
  const [profileOpen, setProfileOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const expiredSyncedRef = useRef<Set<string>>(new Set());

  const realtimeConnected = useRealtimeConnected();
  const {
    data: voterHub,
    isLoading: loading,
    isError: apiUnavailable,
    refetch: refetchVoterHub,
  } = useGetVoterHubQuery(undefined, {
    pollingInterval: realtimeConnected ? 0 : 10_000,
    refetchOnMountOrArgChange: true,
  });
  const sessions = useMemo(() => voterHub?.sessions ?? [], [voterHub?.sessions]);
  const hubEvents = useMemo(() => voterHub?.events ?? [], [voterHub?.events]);
  const { data: majors = [] } = useGetActiveMajorsQuery();
  const submittedIds = new Set(sessions.filter((s) => s.submitted).map((s) => s.id));

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const timers: number[] = [];
    for (const s of sessions) {
      if (!s.deadlineAt || expiredSyncedRef.current.has(s.id)) continue;
      const deadlineMs = new Date(s.deadlineAt).getTime();
      if (Number.isNaN(deadlineMs)) continue;
      const delayMs = Math.max(0, deadlineMs - Date.now()) + 250;
      const timerId = window.setTimeout(() => {
        if (expiredSyncedRef.current.has(s.id)) return;
        expiredSyncedRef.current.add(s.id);
        void refetchVoterHub();
      }, delayMs);
      timers.push(timerId);
    }
    return () => {
      for (const timerId of timers) {
        window.clearTimeout(timerId);
      }
    };
  }, [sessions, refetchVoterHub]);

  const isStaff = user?.role === "STAFF";
  const isAdmin = user?.role === "ADMIN" || user?.role === "SUPER_ADMIN";
  const activeSessions = sessions.filter(
    (s) => !s.deadlineAt || new Date(s.deadlineAt).getTime() > now,
  );
  const majorSession = activeSessions.find((s) => s.electionMode === "BY_MAJOR");
  const wholeSession = activeSessions.find((s) => s.electionMode === "WHOLE");
  const majorEvent = hubEvents.find((e) => e.electionMode === "BY_MAJOR");
  const wholeEvent = hubEvents.find((e) => e.electionMode === "WHOLE");
  const majorTitles = getCategoryTitles(majorEvent ?? majorSession);
  const majorCardTitle =
    majorSession?.eventName || majorEvent?.eventName || "No Major Event";
  const wholeCardTitle =
    wholeSession?.eventName || wholeEvent?.eventName || "No Whole Event";
  const majorDescription =
    majorEvent?.description?.trim() ||
    (majorSession || majorEvent
      ? `Vote for your department's ${majorTitles.pair} candidates from the candidate list.`
      : "No major voting event has been created yet.");
  const wholeDescription =
    wholeEvent?.description?.trim() ||
    (wholeSession || wholeEvent
      ? "Select the overall university King and Queen across all participating engineering majors."
      : "No overall voting event has been created yet.");
  const majorPaused =
    !majorSession && majorEvent?.sessionStatus === "PAUSED";
  const majorEnded =
    !majorSession &&
    !majorPaused &&
    (majorEvent?.eventStatus === "COMPLETED" ||
      majorEvent?.sessionStatus === "COMPLETED");
  const wholePaused =
    !wholeSession && wholeEvent?.sessionStatus === "PAUSED";
  const wholeEnded =
    !wholeSession &&
    !wholePaused &&
    (wholeEvent?.eventStatus === "COMPLETED" ||
      wholeEvent?.sessionStatus === "COMPLETED");
  const staffBlockedFromMajor =
    isStaff && (majorEvent ? !majorEvent.eligible : !majorSession);
  const majorDone = majorSession
    ? submittedIds.has(majorSession.id)
    : Boolean(majorEvent?.submitted);
  const wholeDone = wholeSession
    ? submittedIds.has(wholeSession.id)
    : Boolean(wholeEvent?.submitted);

  const badgeIdentifier = isStaff
    ? [user?.departmentName, user?.position].filter(Boolean).join(" • ") ||
      "Faculty"
    : user?.rollNumber || "Student";

  function handleLogout() {
    const wasStaff = user?.role === "STAFF";
    void logoutSession().finally(() => {
      navigate(wasStaff ? "/teacher-login" : "/login", { replace: true });
    });
  }

  return (
    <RoyalBackground>
      <PageTransition>
        <div
          className="min-h-screen bg-transparent flex flex-col justify-between px-4 sm:px-6 lg:px-8 py-6 sm:py-8"
          style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
        >
        <div className="w-full max-w-[420px] md:max-w-3xl lg:max-w-4xl mx-auto flex-1 flex flex-col">
          {/* Top Bar */}
          <header className="relative flex items-center justify-between gap-3 mb-8 sm:mb-10">
            <div className="relative flex items-center gap-3">
              <button
                type="button"
                onClick={() => setProfileOpen((prev) => !prev)}
                aria-label="Voter profile"
                aria-expanded={profileOpen}
                className="h-11 px-3 sm:px-3.5 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex items-center gap-2.5 text-[#0F172A] hover:border-[#CBD5E1] transition-colors cursor-pointer"
              >
                <User className="w-[18px] h-[18px] shrink-0" strokeWidth={2} />
                <span className="hidden sm:inline text-[13px] font-semibold text-[#0F172A] max-w-[160px] truncate">
                  {user?.name ?? "Voter"}
                </span>
                <span className="hidden md:inline text-[11.5px] font-mono text-[#64748B] bg-[#F1F5F9] px-2 py-0.5 rounded-full">
                  {badgeIdentifier}
                </span>
              </button>

              <AnimatePresence>
                {profileOpen && (
                  <motion.div
                    role="menu"
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.18 }}
                    className="absolute left-0 top-full mt-2 w-64 rounded-2xl bg-white border border-[#E6EAF0] shadow-lg p-4 z-20"
                  >
                    <p className="text-xs font-medium text-[#64748B]">
                      {isStaff
                        ? "Verified Faculty"
                        : isAdmin
                          ? "Administrator"
                          : "Verified Student"}
                    </p>
                    <p className="text-sm font-semibold text-[#0F172A] mt-0.5 truncate">
                      {user?.name ?? "Voter"}
                    </p>
                    <p className="text-xs font-mono text-[#475569] mt-0.5">
                      {badgeIdentifier}
                    </p>
                    {user?.email && (
                      <p className="text-[11px] text-[#64748B] truncate mt-0.5">
                        {user.email}
                      </p>
                    )}
                    {isAdmin && (
                      <Link
                        to="/admin/dashboard"
                        onClick={() => setProfileOpen(false)}
                        className="mt-3 w-full flex items-center justify-center py-2 rounded-xl bg-[#0D1629] hover:bg-[#172542] text-white text-xs font-semibold transition-colors"
                      >
                        Admin Console
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="mt-2.5 w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[#F8FAFC] hover:bg-rose-50 text-[#334155] hover:text-rose-700 border border-[#E2E8F0] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Logout
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div
              role="status"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.04)]"
            >
              <ShieldCheck
                className="w-4 h-4 text-[#15803D] shrink-0"
                strokeWidth={2.2}
              />
              <span className="text-[12px] sm:text-[12.5px] font-semibold text-[#0F172A]">
                Privacy Active
              </span>
            </div>
          </header>

          {/* Page Title */}
          <motion.section
            variants={fadeUpItem}
            initial="hidden"
            animate="visible"
            custom={0.04}
            className="mb-7 sm:mb-9 md:text-center md:max-w-xl md:mx-auto"
          >
            <h1
              className="text-[28px] sm:text-[34px] lg:text-[38px] font-bold text-[#0F172A] tracking-tight leading-tight"
              style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
            >
              Select Your Ballot
            </h1>
            <p className="mt-2.5 text-[13.5px] sm:text-[15px] leading-relaxed text-[#64748B]">
              Cast your vote in each open session. Results remain sealed until
              the gala ceremony.
            </p>
          </motion.section>

          {apiUnavailable && (
            <div
              role="alert"
              className="mb-5 px-4 py-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-medium text-center"
            >
              Voting sessions could not be loaded right now. Please try again in
              a moment.
            </div>
          )}

          {/* Event Cards */}
          <main className="grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-6 items-stretch">
            {/* Session 1: Major King & Queen (BY_MAJOR) */}
            <motion.article
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.1}
              className="bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_28px_rgba(15,23,42,0.04)] hover:shadow-[0_12px_32px_rgba(15,23,42,0.07)] transition-shadow p-6 sm:p-7 flex flex-col"
            >
              <div className="flex items-center justify-between mb-3.5">
                {staffBlockedFromMajor ? (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EEF2F6] text-[#64748B] text-[12px] font-semibold">
                    {majorEvent?.staffDepartment
                      ? "Department Staff Only"
                      : "Students Only"}
                  </span>
                ) : majorDone ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] text-[12px] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2.4} />
                    Voted
                  </span>
                ) : majorSession ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] text-[12px] font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                    Open Now
                  </span>
                ) : majorPaused ? (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#FDF4DC] text-[#6B4E16] text-[12px] font-semibold">
                    Paused
                  </span>
                ) : majorEnded ? (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EEF2F6] text-[#64748B] text-[12px] font-semibold">
                    Ended
                  </span>
                ) : (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EEF2F6] text-[#64748B] text-[12px] font-semibold">
                    {loading
                      ? "Checking…"
                      : wholeSession
                        ? "Inactive Mode"
                        : "Upcoming"}
                  </span>
                )}

                {!staffBlockedFromMajor && majorSession ? (
                  <Award
                    className="w-5 h-5 text-[#C5A059]"
                    strokeWidth={1.9}
                  />
                ) : (
                  <Clock
                    className="w-5 h-5 text-[#64748B]"
                    strokeWidth={1.8}
                  />
                )}
              </div>

              <h2 className="text-[19px] sm:text-[21px] font-bold text-[#0F172A] tracking-tight">
                {loading && !majorSession && !majorEvent
                  ? "Loading event…"
                  : majorCardTitle}
              </h2>
              <p className="mt-2 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B]">
                {majorDescription}
              </p>

              {!staffBlockedFromMajor && majorSession?.deadlineAt && (
                <div className="mt-5 px-4 py-3 rounded-xl bg-[#FDF4DC] border border-[#E6CA8A] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#6B4E16]">
                    <Timer className="w-4 h-4 shrink-0" strokeWidth={2} />
                    <span className="text-[12.5px] sm:text-[13px] font-medium">
                      Voting closes in
                    </span>
                  </div>
                  <span className="text-[14.5px] sm:text-[15px] font-bold text-[#4A340B] tabular-nums tracking-tight">
                    {formatCountdown(
                      getRemainingSeconds(majorSession.deadlineAt, now),
                    )}
                  </span>
                </div>
              )}

              <div className="mt-5 md:mt-auto pt-4">
                {staffBlockedFromMajor ? (
                  <button
                    type="button"
                    disabled
                    className="w-full h-[50px] rounded-xl bg-[#F8FAFC] text-[#64748B] border border-[#E2E8F0] text-[14px] font-semibold cursor-not-allowed"
                  >
                    {majorEvent?.staffDepartment
                      ? `${majorEvent.staffDepartment} staff only`
                      : "Staff vote in Whole Mode only"}
                  </button>
                ) : majorDone ? (
                  <button
                    type="button"
                    disabled
                    className="w-full h-[50px] rounded-xl bg-[#E2E8F0] text-[#64748B] border border-[#CBD5E1]/70 text-[15px] font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
                  >
                    <CheckCircle2
                      className="w-4 h-4 shrink-0"
                      strokeWidth={2.2}
                    />
                    Completed
                  </button>
                ) : majorSession ? (
                  <Link
                    to={`/vote/unified/${majorSession.id}`}
                    className="w-full h-[50px] rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold inline-flex items-center justify-center transition-all shadow-sm"
                  >
                    Vote Now
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="w-full h-[50px] rounded-xl bg-white text-[#64748B] border border-[#E2E8F0] text-[14px] font-semibold opacity-65 cursor-not-allowed"
                  >
                    {majorPaused
                      ? "Paused"
                      : majorEnded
                        ? "Completed"
                        : wholeSession
                          ? "Unavailable while Whole Mode is Active"
                          : "Opens Soon"}
                  </button>
                )}
              </div>
            </motion.article>

            {/* Session 2: The Whole King & Queen (WHOLE) */}
            <motion.article
              variants={fadeUpItem}
              initial="hidden"
              animate="visible"
              custom={0.18}
              className="bg-white rounded-[22px] sm:rounded-[24px] border border-[#E6EAF0] shadow-[0_8px_28px_rgba(15,23,42,0.04)] hover:shadow-[0_12px_32px_rgba(15,23,42,0.07)] transition-shadow p-6 sm:p-7 flex flex-col"
            >
              <div className="flex items-center justify-between mb-3.5">
                {wholeDone ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] text-[12px] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2.4} />
                    Voted
                  </span>
                ) : wholeSession ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] text-[12px] font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A]" />
                    Open Now
                  </span>
                ) : wholePaused ? (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#FDF4DC] text-[#6B4E16] text-[12px] font-semibold">
                    Paused
                  </span>
                ) : wholeEnded ? (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EEF2F6] text-[#64748B] text-[12px] font-semibold">
                    Ended
                  </span>
                ) : (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EEF2F6] text-[#64748B] text-[12px] font-semibold">
                    {loading
                      ? "Checking…"
                      : majorSession
                        ? "Inactive Mode"
                        : "Upcoming"}
                  </span>
                )}

                {wholeSession ? (
                  <Award
                    className="w-5 h-5 text-[#C5A059]"
                    strokeWidth={1.9}
                  />
                ) : (
                  <Clock
                    className="w-5 h-5 text-[#64748B]"
                    strokeWidth={1.8}
                  />
                )}
              </div>

              <h2 className="text-[19px] sm:text-[21px] font-bold text-[#0F172A] tracking-tight">
                {loading && !wholeSession && !wholeEvent
                  ? "Loading event…"
                  : wholeCardTitle}
              </h2>
              <p className="mt-2 text-[13.5px] sm:text-[14px] leading-relaxed text-[#64748B]">
                {wholeDescription}
              </p>

              {wholeSession?.deadlineAt && (
                <div className="mt-5 px-4 py-3 rounded-xl bg-[#FDF4DC] border border-[#E6CA8A] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#6B4E16]">
                    <Timer className="w-4 h-4 shrink-0" strokeWidth={2} />
                    <span className="text-[12.5px] sm:text-[13px] font-medium">
                      Voting closes in
                    </span>
                  </div>
                  <span className="text-[14.5px] sm:text-[15px] font-bold text-[#4A340B] tabular-nums tracking-tight">
                    {formatCountdown(
                      getRemainingSeconds(wholeSession.deadlineAt, now),
                    )}
                  </span>
                </div>
              )}

              <div className="mt-5 md:mt-auto pt-4">
                {wholeDone ? (
                  <button
                    type="button"
                    disabled
                    className="w-full h-[50px] rounded-xl bg-[#E2E8F0] text-[#64748B] border border-[#CBD5E1]/70 text-[15px] font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed"
                  >
                    <CheckCircle2
                      className="w-4 h-4 shrink-0"
                      strokeWidth={2.2}
                    />
                    Completed
                  </button>
                ) : wholeSession ? (
                  <Link
                    to={`/vote/unified/${wholeSession.id}`}
                    className="w-full h-[50px] rounded-xl bg-[#0D1629] hover:bg-[#172542] active:scale-[0.99] text-white text-[15px] font-semibold inline-flex items-center justify-center transition-all shadow-sm"
                  >
                    Vote Now
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(true)}
                    className="w-full h-[50px] rounded-xl bg-white hover:bg-[#F8FAFC] active:scale-[0.99] border border-[#E2E8F0] text-[#0F172A] text-[15px] font-semibold transition-all cursor-pointer"
                  >
                    Preview Majors
                  </button>
                )}
              </div>
            </motion.article>
          </main>
        </div>

        {/* Footer */}
        <footer className="pt-10 pb-2 flex items-center justify-center gap-1.5 text-[12px] text-[#64748B]">
          <Lock className="w-3.5 h-3.5 shrink-0 text-[#64748B]" />
          <span>Anonymous &amp; Separated Ballot</span>
        </footer>

        {/* Preview Majors Modal */}
        <AnimatePresence>
          {previewOpen && (
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Participating majors"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setPreviewOpen(false)}
              className="fixed inset-0 z-50 bg-[#0F172A]/40 backdrop-blur-[2px] flex items-center justify-center px-4"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 10 }}
                transition={{ duration: 0.2 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-[440px] bg-white rounded-[24px] border border-[#E6EAF0] shadow-2xl p-6 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2
                      className="text-[22px] font-bold text-[#0F172A] leading-tight"
                      style={{ fontFamily: "'Playfair Display', Georgia, serif" }}
                    >
                      Participating Majors
                    </h2>
                    {majors.length > 0 && (
                      <p className="mt-1 text-[12.5px] font-medium text-[#64748B]">
                        {majors.length} participating {majors.length === 1 ? "department" : "departments"}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="Close preview"
                    onClick={() => setPreviewOpen(false)}
                    className="w-9 h-9 shrink-0 rounded-full bg-[#F8FAFC] hover:bg-[#EEF2F6] border border-[#E2E8F0] flex items-center justify-center text-[#0F172A] transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {majors.length === 0 ? (
                  <p className="text-sm text-[#64748B] py-4 text-center">
                    No active majors loaded yet.
                  </p>
                ) : (
                  <div className="vh-majors-scroll space-y-2.5 max-h-[360px] overflow-y-auto pr-1.5 -mr-1">
                    {majors.map((m) => {
                      const badgeMeta = getMajorBadgeColors(m.badgeStyle);
                      const stripeColor =
                        badgeMeta.color === "white"
                          ? "#0f172a"
                          : badgeMeta.color === "yellow"
                            ? "#eab308"
                            : badgeMeta.background;
                      return (
                        <div
                          key={m.id}
                          className="relative overflow-hidden pl-4 pr-3.5 py-3 rounded-2xl bg-white border border-[#E6EAF0] shadow-[0_2px_10px_rgba(15,23,42,0.03)] hover:border-[#CBD5E1] transition-colors flex items-center gap-3"
                        >
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-2.5 bottom-2.5 w-[4px] rounded-r-full"
                            style={{ backgroundColor: stripeColor }}
                          />
                          <span
                            className="min-w-[60px] h-9 px-3 rounded-xl inline-flex items-center justify-center text-[12.5px] font-bold tracking-wide shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                            style={getMajorBadgeStyle(m.badgeStyle)}
                          >
                            {m.code}
                          </span>
                          <p className="text-[13.5px] sm:text-[14px] font-semibold text-[#0F172A] leading-snug min-w-0">
                            {m.name}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="w-full h-11 rounded-xl bg-[#0D1629] hover:bg-[#172542] text-white text-sm font-semibold transition-all cursor-pointer"
                >
                  Close
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      </PageTransition>
    </RoyalBackground>
  );
}
