import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate, useSearchParams } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  StatusBadge,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import {
  IconBallot,
  IconCheck,
  IconDelete,
  IconEdit,
  IconGroup,
  IconHowToReg,
  IconLockReset,
  IconMailCheck,
  IconPersonAdd,
  IconSearch,
} from "../components/icons/StitchIcons";
import { getAccessToken, getAuthenticatedUser, listActiveMajors } from "../services/auth";
import {
  createAdminUser,
  deleteAdminUser,
  listAdminUsers,
  resetAdminUserPassword,
  updateAdminUser,
  type AdminUserRow,
} from "../services/users";
import type { MajorOption } from "../types/auth";
import "./admin-dashboard-page.css";
import "./admin-pages-redesign.css";

const STANDARD_YEARS = ["I", "II", "III", "IV", "V"] as const;
const ROMAN_YEAR_ORDER = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

function extractYearFromRollNumber(rollNumber: string | null | undefined): string | null {
  if (typeof rollNumber !== "string") return null;
  const trimmed = rollNumber.trim().toUpperCase();
  const dotIndex = trimmed.indexOf(".");
  if (dotIndex <= 0) return null;
  const prefix = trimmed.slice(0, dotIndex).trim();
  return prefix.length > 0 ? prefix : null;
}

function compareYearLabels(a: string, b: string): number {
  const ai = ROMAN_YEAR_ORDER.indexOf(a);
  const bi = ROMAN_YEAR_ORDER.indexOf(b);
  if (ai !== -1 && bi !== -1) return ai - bi;
  if (ai !== -1) return -1;
  if (bi !== -1) return 1;
  return a.localeCompare(b);
}

function s1s2Label(row: AdminUserRow): string {
  const a = row.s1Voted === null ? "–" : row.s1Voted ? "Yes" : "No";
  const b = row.s2Voted === null ? "–" : row.s2Voted ? "Yes" : "No";
  return `${a} / ${b}`;
}

export function StudentManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <StudentManagementContent isSuperAdmin={user.role === "SUPER_ADMIN"} />;
}

function StudentManagementContent({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [allStudents, setAllStudents] = useState<AdminUserRow[]>([]);
  const [majors, setMajors] = useState<MajorOption[]>([]);
  const search = searchParams.get("q") ?? "";
  const [yearFilter, setYearFilter] = useState("ALL");
  const [majorFilter, setMajorFilter] = useState("ALL");
  const [votedFilter, setVotedFilter] = useState<"ALL" | "VOTED" | "NOT_VOTED">("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "SUSPENDED">("ALL");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  const [panelMode, setPanelMode] = useState<"create" | "edit" | "reset">("create");
  const [selected, setSelected] = useState<AdminUserRow | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [majorId, setMajorId] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<AdminUserRow | null>(null);
  const [confirmStatus, setConfirmStatus] = useState<AdminUserRow | null>(null);

  useEffect(() => {
    let active = true;
    void listActiveMajors()
      .then((list) => {
        if (!active) return;
        setMajors(list);
        setMajorId((prev) => prev || list[0]?.id || "");
      })
      .catch(() => { /* major dropdown is optional */ });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void listAdminUsers({ role: "STUDENT" })
      .then((rows) => {
        if (!active) return;
        setAllStudents(rows);
        setError("");
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load students");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  const yearOptions = useMemo(() => {
    const years = new Set<string>(STANDARD_YEARS);
    for (const s of allStudents) {
      const year = extractYearFromRollNumber(s.rollNumber);
      if (year) years.add(year);
    }
    return [...years].sort(compareYearLabels);
  }, [allStudents]);

  const hasUnknownYear = useMemo(
    () => allStudents.some((s) => extractYearFromRollNumber(s.rollNumber) === null),
    [allStudents],
  );

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allStudents.filter((s) => {
      if (yearFilter !== "ALL") {
        const studentYear = extractYearFromRollNumber(s.rollNumber);
        if (yearFilter === "UNKNOWN" && studentYear !== null) return false;
        if (yearFilter !== "UNKNOWN" && studentYear !== yearFilter) return false;
      }
      if (majorFilter !== "ALL") {
        if (majorFilter === "UNASSIGNED" && s.majorId) return false;
        if (majorFilter !== "UNASSIGNED" && s.majorId !== majorFilter) return false;
      }
      if (statusFilter !== "ALL" && s.status !== statusFilter) return false;
      if (votedFilter === "VOTED" && !(s.s1Voted || s.s2Voted)) return false;
      if (votedFilter === "NOT_VOTED" && (s.s1Voted || s.s2Voted)) return false;
      if (q) {
        const haystacks = [s.name, s.email ?? "", s.rollNumber ?? "", s.majorCode, s.majorName];
        if (!haystacks.some((val) => val.toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [allStudents, search, yearFilter, majorFilter, statusFilter, votedFilter]);

  const studentPage = paginateRows(filteredStudents, page, TABLE_PAGE_SIZE);

  const activeCount = allStudents.filter((s) => s.status === "ACTIVE").length;
  const verifiedCount = allStudents.filter((s) => s.emailVerified).length;
  const votedCount = allStudents.filter((s) => s.s1Voted || s.s2Voted).length;

  function beginCreate() {
    setDrawerOpen(true);
    setPanelMode("create");
    setSelected(null);
    setFullName("");
    setEmail("");
    setRollNumber("");
    setMajorId(majors[0]?.id ?? "");
    setPassword("");
    setConfirmPassword("");
    setError("");
    setNotice("");
  }

  function beginEdit(row: AdminUserRow) {
    setDrawerOpen(true);
    setPanelMode("edit");
    setSelected(row);
    setFullName(row.name);
    setEmail(row.email ?? "");
    setRollNumber(row.rollNumber ?? "");
    setMajorId(row.majorId ?? "");
    setPassword("");
    setConfirmPassword("");
    setError("");
    setNotice("");
  }

  function beginReset(row: AdminUserRow) {
    setDrawerOpen(true);
    setPanelMode("reset");
    setSelected(row);
    setFullName(row.name);
    setPassword("");
    setConfirmPassword("");
    setError("");
    setNotice("");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) {
      setError("Only a Super Admin can create or modify student accounts.");
      return;
    }
    if (panelMode !== "edit") {
      if (password.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (panelMode === "reset" && selected) {
        await resetAdminUserPassword(selected.id, password);
        setNotice(`Password reset for ${selected.name}. Active sessions were revoked.`);
      } else if (panelMode === "edit" && selected) {
        await updateAdminUser(selected.id, {
          name: fullName.trim(),
          email: email.trim(),
          rollNumber: rollNumber.trim(),
          majorId: majorId || null,
        });
        setNotice(`Updated student account for ${fullName.trim()}.`);
      } else {
        await createAdminUser({
          role: "STUDENT",
          name: fullName.trim(),
          email: email.trim(),
          rollNumber: rollNumber.trim(),
          majorId: majorId || null,
          password,
        });
        setNotice(`Created student account for ${fullName.trim()}.`);
      }
      beginCreate();
      setDrawerOpen(false);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save student account");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus() {
    if (!confirmStatus) return;
    const target = confirmStatus;
    const nextStatus = target.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    setConfirmStatus(null);
    setError("");
    try {
      await updateAdminUser(target.id, { status: nextStatus });
      setNotice(
        `${target.name} is now ${nextStatus === "ACTIVE" ? "Active" : "Suspended"}.`,
      );
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update student status");
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    setError("");
    try {
      await deleteAdminUser(target.id);
      setNotice(`Removed student account for ${target.name}.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete student account");
    }
  }

  const panelTitle =
    panelMode === "reset"
      ? "Reset Student Password"
      : panelMode === "edit"
        ? "Edit Student Account"
        : "Add Student Account";

  return (
    <AdminLayout title="Student Management">
      <div className="cc-page-heading">
        <div>
          <h1>Student Management</h1>
          <p>
            {isSuperAdmin
              ? "Manage registered student voters, verify accounts, and monitor Major/Whole ballot completion."
              : "View registered student voters and monitor ballot completion."}
          </p>
        </div>
        {isSuperAdmin && (
          <button className="cc-primary" type="button" onClick={beginCreate}>
            <IconPersonAdd width={18} height={18} />
            <span>Add Student</span>
          </button>
        )}
      </div>

      {/* Summary KPIs */}
      <section aria-label="Student summary" className="cc-dashboard-stats">
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Total Students</h2>
            <span className="st-kpi-icon is-slate" aria-hidden="true">
              <IconGroup width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{allStudents.length}</strong>
            <p>Registered student accounts</p>
          </div>
        </article>

        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Active Students</h2>
            <span className="st-kpi-icon is-green" aria-hidden="true">
              <IconHowToReg width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{activeCount}</strong>
            <p>Eligible to sign in and vote</p>
          </div>
        </article>

        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Verified Emails</h2>
            <span className="st-kpi-icon is-gold" aria-hidden="true">
              <IconMailCheck width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{verifiedCount}</strong>
            <p>OTP email verified</p>
          </div>
        </article>

        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Voted (S1 or S2)</h2>
            <span className="st-kpi-icon is-gold" aria-hidden="true">
              <IconBallot width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{votedCount}</strong>
            <p>Recorded student ballots</p>
          </div>
        </article>
      </section>

      {/* Filters */}
      <section
        className="cc-content-card st-student-filters"
        aria-label="Student filters"
      >
        <div className="cm-search-wrap">
          <span className="cm-search-icon" aria-hidden="true">
            <IconSearch width={18} height={18} />
          </span>
          <input
            type="search"
            aria-label="Search students"
            placeholder="Search name, email, or roll no..."
            value={search}
            onChange={(e) => {
              const next = e.currentTarget.value;
              setPage(1);
              setSearchParams(
                next ? { q: next } : {},
                { replace: true },
              );
            }}
          />
        </div>
        <select
          aria-label="Filter by year"
          value={yearFilter}
          onChange={(e) => {
            setYearFilter(e.currentTarget.value);
            setPage(1);
          }}
        >
          <option value="ALL">Year: All</option>
          {yearOptions.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
          {hasUnknownYear && <option value="UNKNOWN">Unknown</option>}
        </select>
        <select
          aria-label="Filter by major"
          value={majorFilter}
          onChange={(e) => {
            setMajorFilter(e.currentTarget.value);
            setPage(1);
          }}
        >
          <option value="ALL">Major: All</option>
          {majors.map((m) => (
            <option key={m.id} value={m.id}>
              {m.code}
            </option>
          ))}
          <option value="UNASSIGNED">Unassigned</option>
        </select>
        <select
          aria-label="Filter by voting status"
          value={votedFilter}
          onChange={(e) => {
            setVotedFilter(e.currentTarget.value as "ALL" | "VOTED" | "NOT_VOTED");
            setPage(1);
          }}
        >
          <option value="ALL">Ballot: All</option>
          <option value="VOTED">Voted</option>
          <option value="NOT_VOTED">Not Voted</option>
        </select>
        <select
          aria-label="Filter by account status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.currentTarget.value as "ALL" | "ACTIVE" | "SUSPENDED");
            setPage(1);
          }}
        >
          <option value="ALL">Status: All</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
        </select>
      </section>

      {error && !drawerOpen && <ErrorState>{error}</ErrorState>}
      {notice && (
        <p className="cc-feedback" role="status">
          {notice}
        </p>
      )}

      {loading ? (
        <LoadingState>Loading students…</LoadingState>
      ) : (
        <div className="st-full-width">
          <section className="cc-content-card" style={{ padding: 16, minWidth: 0 }}>
            {filteredStudents.length === 0 ? (
              <EmptyState>
                {allStudents.length === 0
                  ? "No registered students yet."
                  : "No students match these filters."}
              </EmptyState>
            ) : (
              <>
              <DataTable label="Student accounts">
                <thead>
                  <tr>
                    <th style={{ padding: "10px 6px" }}>Student</th>
                    <th style={{ padding: "10px 6px" }}>Roll No.</th>
                    <th style={{ padding: "10px 6px" }}>Major</th>
                    <th style={{ padding: "10px 6px" }}>Verified</th>
                    <th style={{ padding: "10px 6px" }}>Status</th>
                    <th style={{ padding: "10px 6px" }}>S1 / S2</th>
                    {isSuperAdmin && (
                      <th style={{ padding: "10px 6px", textAlign: "right" }}>Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {studentPage.items.map((row) => (
                    <tr
                      key={row.id}
                      className={selected?.id === row.id ? "is-selected" : undefined}
                    >
                      <td style={{ padding: "12px 6px" }}>
                        <strong style={{ display: "block" }}>{row.name}</strong>
                        <small style={{ color: "#5f6e84", fontSize: 12 }}>{row.email ?? "—"}</small>
                      </td>
                      <td className="cc-tabular" style={{ padding: "12px 6px", fontSize: 13 }}>
                        {row.rollNumber ?? "—"}
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <span className="cc-code is-navy">{row.majorCode}</span>
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <span className={`cc-badge ${row.emailVerified ? "is-active" : "is-paused"}`}>
                          {row.emailVerified ? "Verified" : "Pending"}
                        </span>
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <StatusBadge status={row.status} />
                          {isSuperAdmin && (
                            <button
                              type="button"
                              role="switch"
                              className="st-switch"
                              aria-checked={row.status === "ACTIVE"}
                              aria-label={`Toggle active status for ${row.name}`}
                              onClick={() => setConfirmStatus(row)}
                            >
                              <span className="st-switch-thumb">
                                {row.status === "ACTIVE" && <IconCheck width={11} height={11} />}
                              </span>
                            </button>
                          )}
                        </div>
                      </td>
                      <td
                        className="cc-tabular"
                        style={{
                          padding: "12px 6px",
                          fontSize: 12.5,
                          fontWeight: 600,
                          color: row.s1Voted || row.s2Voted ? "#005236" : "#5f6e84",
                        }}
                      >
                        {s1s2Label(row)}
                      </td>
                      {isSuperAdmin && (
                        <td style={{ padding: "12px 6px" }}>
                          <div style={{ display: "flex", justifyContent: "flex-end", gap: 2 }}>
                            <button
                              type="button"
                              className="st-icon-btn"
                              style={{ width: 32, height: 32 }}
                              aria-label={`Edit ${row.name}`}
                              onClick={() => beginEdit(row)}
                            >
                              <IconEdit width={15} height={15} />
                            </button>
                            <button
                              type="button"
                              className="st-icon-btn"
                              style={{ width: 32, height: 32 }}
                              aria-label={`Reset password for ${row.name}`}
                              onClick={() => beginReset(row)}
                            >
                              <IconLockReset width={15} height={15} />
                            </button>
                            <button
                              type="button"
                              className="st-icon-btn is-danger"
                              style={{ width: 32, height: 32 }}
                              aria-label={`Delete ${row.name}`}
                              onClick={() => setConfirmDelete(row)}
                            >
                              <IconDelete width={15} height={15} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              <TablePagination
                page={studentPage.page}
                total={studentPage.total}
                onPageChange={setPage}
                label="Student accounts pagination"
              />
              </>
            )}
          </section>

          {drawerOpen && (
            <FormDrawer title={panelTitle} onClose={() => setDrawerOpen(false)}>
              <div className="st-side-panel st-drawer-form">
                {error && <ErrorState>{error}</ErrorState>}
                <form onSubmit={(e) => void handleSubmit(e)}>
                {panelMode !== "reset" && (
                  <>
                    <label>
                      Full Name
                      <input
                        required
                        maxLength={255}
                        placeholder="Kyaw Zin Htet"
                        value={fullName}
                        onChange={(e) => setFullName(e.currentTarget.value)}
                      />
                    </label>

                    <label>
                      Email
                      <input
                        required
                        type="email"
                        maxLength={255}
                        placeholder="student@university.edu"
                        value={email}
                        onChange={(e) => setEmail(e.currentTarget.value)}
                      />
                    </label>

                    <label>
                      Roll No.
                      <input
                        required
                        maxLength={100}
                        placeholder="V.IT-3"
                        value={rollNumber}
                        onChange={(e) => setRollNumber(e.currentTarget.value)}
                      />
                    </label>

                    <label>
                      Major Assignment
                      <select
                        value={majorId}
                        onChange={(e) => setMajorId(e.currentTarget.value)}
                      >
                        <option value="">Unassigned</option>
                        {majors.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.code} — {m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}

                {panelMode !== "edit" && (
                  <>
                    <label>
                      {panelMode === "reset" ? "New Password" : "Password"}
                      <input
                        required
                        minLength={6}
                        maxLength={128}
                        type="password"
                        autoComplete="new-password"
                        placeholder="Min. 6 characters"
                        value={password}
                        onChange={(e) => setPassword(e.currentTarget.value)}
                      />
                    </label>
                    <label>
                      Confirm Password
                      <input
                        required
                        minLength={6}
                        maxLength={128}
                        type="password"
                        autoComplete="new-password"
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.currentTarget.value)}
                      />
                    </label>
                  </>
                )}

                <p style={{ margin: 0, fontSize: 12, color: "#5f6e84", lineHeight: 1.5 }}>
                  Students can also self-register on <code>/register</code> with their email, full
                  name, roll number, and password.
                </p>

                <div className="st-grid-2">
                  <button className="cc-secondary" type="button" onClick={() => setDrawerOpen(false)}>
                    Cancel
                  </button>
                  <button className="cc-primary" type="submit" disabled={saving}>
                    {saving
                      ? "Saving…"
                      : panelMode === "reset"
                        ? "Update Password"
                        : panelMode === "edit"
                          ? "Save Changes"
                          : "Create Student"}
                  </button>
                </div>
              </form>
              </div>
            </FormDrawer>
          )}
        </div>
      )}

      {confirmStatus && (
        <ConfirmDialog
          title={
            confirmStatus.status === "ACTIVE" ? "Suspend student account" : "Activate student account"
          }
          onCancel={() => setConfirmStatus(null)}
          onConfirm={() => void handleToggleStatus()}
        >
          {confirmStatus.status === "ACTIVE"
            ? `Suspend ${confirmStatus.name}? Their active refresh sessions will be revoked immediately.`
            : `Reactivate ${confirmStatus.name} so they can sign in and vote again?`}
        </ConfirmDialog>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete student account"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => void handleDelete()}
        >
          Remove <strong>{confirmDelete.name}</strong>
          {confirmDelete.email ? ` (${confirmDelete.email})` : ""}? Students with
          recorded voting participation cannot be deleted; suspend them instead.
        </ConfirmDialog>
      )}
    </AdminLayout>
  );
}
