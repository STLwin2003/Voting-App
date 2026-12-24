import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { X } from "lucide-react";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  TablePagination,
} from "../components/admin/AdminControls";
import { IconSearch } from "../components/icons/StitchIcons";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  listVotingHistory,
  VOTING_HISTORY_PAGE_SIZE,
  type VotingHistoryPagination,
  type VotingHistoryRow,
} from "../services/voting-history";
import "./admin-dashboard-page.css";
import "./admin-pages-redesign.css";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function formatVoteTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const day = String(date.getDate()).padStart(2, "0");
  const month = MONTH_SHORT[date.getMonth()];
  const year = date.getFullYear();
  const rawHours = date.getHours();
  const period = rawHours >= 12 ? "PM" : "AM";
  const hours = rawHours % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hours}:${minutes} ${period}`;
}

function formatVoterInfo(row: VotingHistoryRow): string {
  const majorLabel = row.majorCode || row.majorName || null;
  if (row.rollNumber && majorLabel) return `${row.rollNumber} / ${majorLabel}`;
  if (row.rollNumber) return row.rollNumber;
  if (majorLabel) return majorLabel;
  return row.voterRole === "STAFF" ? "Faculty / Staff" : "—";
}

export function VotingHistoryPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <VotingHistoryContent />;
}

function VotingHistoryContent() {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<VotingHistoryRow[]>([]);
  const [pagination, setPagination] = useState<VotingHistoryPagination>({
    page: 1,
    limit: VOTING_HISTORY_PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    void listVotingHistory({
      search: debouncedSearch,
      page,
      limit: VOTING_HISTORY_PAGE_SIZE,
    })
      .then((result) => {
        if (!active) return;
        setRows(result.history);
        setPagination(result.pagination);
        setError("");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : "Could not load voting history");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [debouncedSearch, page, reload]);

  function handleSearchChange(value: string) {
    setSearchInput(value);
    setPage(1);
    setLoading(true);
  }

  function handleClearSearch() {
    setSearchInput("");
    setDebouncedSearch("");
    setPage(1);
    setLoading(true);
  }

  function handlePageChange(nextPage: number) {
    setPage(nextPage);
    setLoading(true);
  }

  function handleRetry() {
    setLoading(true);
    setError("");
    setReload((n) => n + 1);
  }

  return (
    <AdminLayout title="Voting History">
      <div className="cc-page-heading">
        <div>
          <h1>Voting History</h1>
          <p>
            Search submitted voting records by student name to inspect voter details, chosen
            candidates, and submission timestamps.
          </p>
        </div>
      </div>

      {/* Top Search Box */}
      <section
        className="cc-content-card"
        aria-label="Search voting history"
        style={{ padding: 16, marginBottom: 16 }}
      >
        <div
          className="cm-search-wrap"
          style={{ position: "relative", width: "100%" }}
        >
          <span className="cm-search-icon" aria-hidden="true">
            <IconSearch width={18} height={18} />
          </span>
          <input
            type="search"
            aria-label="Search voting history by student name"
            placeholder="Search by student name (e.g. Mg Aung)..."
            value={searchInput}
            onChange={(e) => handleSearchChange(e.currentTarget.value)}
            style={{ width: "100%", paddingRight: searchInput ? 44 : 14 }}
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={handleClearSearch}
              style={{
                position: "absolute",
                right: 8,
                top: "50%",
                transform: "translateY(-50%)",
                width: 30,
                height: 30,
                borderRadius: 8,
                border: "none",
                background: "transparent",
                color: "#64748b",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X width={16} height={16} />
            </button>
          )}
        </div>
      </section>

      {error && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
          <ErrorState>{error}</ErrorState>
          <button type="button" className="cc-secondary" onClick={handleRetry}>
            Retry
          </button>
        </div>
      )}

      {/* Voting History Table */}
      <section className="cc-content-card" style={{ padding: 16, minWidth: 0 }}>
        {loading ? (
          <LoadingState>Loading voting history…</LoadingState>
        ) : rows.length === 0 ? (
          <EmptyState>No voting history found.</EmptyState>
        ) : (
          <>
            <DataTable label="Voting history">
              <thead>
                <tr>
                  <th style={{ padding: "12px 8px", minWidth: 150 }}>Name</th>
                  <th style={{ padding: "12px 8px", minWidth: 180 }}>Info</th>
                  <th style={{ padding: "12px 8px", minWidth: 230 }}>Candidate</th>
                  <th style={{ padding: "12px 8px", minWidth: 175 }}>Time</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td style={{ padding: "12px 8px", overflowWrap: "anywhere" }}>
                      <strong>{row.studentName}</strong>
                    </td>
                    <td className="cc-tabular" style={{ padding: "12px 8px", fontSize: 13.5, color: "#334155", overflowWrap: "anywhere" }}>
                      {formatVoterInfo(row)}
                    </td>
                    <td style={{ padding: "12px 8px", fontSize: 13.5, overflowWrap: "anywhere" }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <span>
                          <span style={{ color: "#64748b", fontWeight: 600 }}>King:</span>{" "}
                          {row.kingCandidateName} (No. {row.kingBibNumber})
                        </span>
                        <span>
                          <span style={{ color: "#64748b", fontWeight: 600 }}>Queen:</span>{" "}
                          {row.queenCandidateName} (No. {row.queenBibNumber})
                        </span>
                      </div>
                    </td>
                    <td className="cc-tabular" style={{ padding: "12px 8px", fontSize: 13, color: "#475569", whiteSpace: "nowrap" }}>
                      {formatVoteTimestamp(row.votedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>

            <TablePagination
              page={pagination.page}
              total={pagination.total}
              pageSize={pagination.limit}
              onPageChange={handlePageChange}
              disabled={loading}
              label="Voting history pagination"
            />
          </>
        )}
      </section>
    </AdminLayout>
  );
}
