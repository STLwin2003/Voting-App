import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { motion } from "framer-motion";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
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
  const [category, setCategory] = useState<"" | DashboardCategory>("");
  const [majorId, setMajorId] = useState("");
  const [page, setPage] = useState(1);
  const [blurOverride, setBlurOverride] = useState<boolean | null>(null);
  const [now, setNow] = useState(Date.now);
  const realtimeConnected = useRealtimeConnected();

  const { data: settings } = useGetSystemSettingsQuery();
  const {
    data,
    isLoading: loading,
    error: queryError,
  } = useGetDashboardQuery(category ? { category } : undefined, {
    // WebSocket pushes trigger instant invalidation; only poll when disconnected.
    pollingInterval: realtimeConnected ? 0 : 15_000,
  });

  const blurVotes = blurOverride ?? Boolean(settings?.privacyBlurDefault);
  const error =
    queryError && "message" in queryError && typeof queryError.message === "string"
      ? queryError.message
      : queryError
        ? "Could not load leaderboard"
        : "";

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  const majors = data?.votesByMajor ?? [];
  const rows = (data?.leaderboard ?? []).filter((r) => !majorId || r.majorId === majorId);
  const session = data?.selectedSession;

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: "#ffffff", color: "#0f172a", fontFamily: '"Plus Jakarta Sans", Inter, sans-serif' }}>
      <header style={{ position: "sticky", top: 0, zIndex: 20, background: "#0f172a", color: "#ffffff", padding: "12px clamp(16px, 4vw, 64px)", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 14, borderBottom: "1px solid #e2e8f0" }}>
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
                Top King &amp; Queen candidates across participating departments
              </p>
            </div>

            {session && (session.status === "RUNNING" || session.status === "PAUSED") && (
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
                  {formatClock(session.deadlineAt, session.status, session.remainingMs, now)}
                </span>
              </div>
            )}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            <div role="tablist" aria-label="Category filter" style={{ display: "inline-flex", padding: 4, borderRadius: 12, background: "#faf8f5", border: "1px solid #e2e8f0" }}>
              {(["", "KING", "QUEEN"] as const).map((cat) => (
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
                    {cat === "" ? "All" : cat === "KING" ? "King" : "Queen"}
                  </span>
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by major"
              onChange={(e) => {
                setMajorId(e.currentTarget.value);
                setPage(1);
              }}
              style={{ height: 48, padding: "0 14px", borderRadius: 12, border: "1px solid #e2e8f0", background: "#faf8f5", fontSize: 13, fontWeight: 600, color: "#0f172a", lineHeight: "normal" }}
              value={majorId}
            >
              <option value="">Major: All</option>
              {majors.map((m) => (
                <option key={m.majorId} value={m.majorId}>{m.majorName}</option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <LoadingState>Loading live standings…</LoadingState>
        ) : error ? (
          <ErrorState>{error}</ErrorState>
        ) : rows.length === 0 ? (
          <EmptyState>No candidates match the selected leaderboard filters.</EmptyState>
        ) : (() => {
          const pagedRows = paginateRows(rows, page, TABLE_PAGE_SIZE);
          return (
          <>
          <div style={{ flex: 1, overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", minWidth: 680 }}>
              <thead>
                <tr style={{ background: "#f2f0ed", borderTop: "2px solid #cbd5e1", borderBottom: "2px solid #cbd5e1" }}>
                  <th style={{ padding: "14px 18px", fontSize: 16, fontWeight: 700 }}>Rank</th>
                  <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Candidate No.</th>
                  <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Candidate Name</th>
                  <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Title</th>
                  <th style={{ padding: "14px 16px", fontSize: 16, fontWeight: 700 }}>Major</th>
                  <th style={{ padding: "14px 18px", fontSize: 16, fontWeight: 700, textAlign: "right" }}>Votes</th>
                </tr>
              </thead>
              <tbody>
                {pagedRows.items.map((row) => {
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
                      <td style={{ padding: "16px 18px", fontFamily: '"Roboto", sans-serif', fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                        {row.rank !== null ? `#${row.rank}` : "—"}
                      </td>
                      <td style={{ padding: "16px", fontFamily: '"Roboto", sans-serif', fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums", ...blurStyle }}>
                        {row.category === "KING" ? "King" : "Queen"} #{row.bibNumber.replace(/^#/, "")}
                      </td>
                      <td style={{ padding: "16px", fontFamily: '"Playfair Display", Georgia, serif', fontSize: 20, fontWeight: 700, ...blurStyle }}>
                        {row.name}
                      </td>
                      <td style={{ padding: "16px" }}>
                        <span style={{ display: "inline-flex", padding: "4px 16px", borderRadius: 9999, background: st.pillBg, color: st.pillColor, fontSize: 14, fontWeight: 600 }}>
                          {row.category === "KING" ? "King" : "Queen"}
                        </span>
                      </td>
                      <td style={{ padding: "16px", fontSize: 18, fontWeight: 600 }}>
                        {row.majorName}
                      </td>
                      <td style={{ padding: "16px 18px", textAlign: "right", fontFamily: '"Roboto", sans-serif', fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums", ...blurStyle }}>
                        {row.votes.toLocaleString()}
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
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
    </div>
  );
}
