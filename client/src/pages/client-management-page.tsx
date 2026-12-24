import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import {
  IconClose,
  IconDelete,
  IconEdit,
  IconSearch,
} from "../components/icons/StitchIcons";
import {
  canAdminWrite,
  getAccessToken,
  getAuthenticatedUser,
  listActiveMajors,
} from "../services/auth";
import {
  createAdminUser,
  deleteAdminUser,
  listAdminUsers,
  updateAdminUser,
  type AdminUserRow,
} from "../services/users";
import type { MajorOption } from "../types/auth";
import "./admin-pages-redesign.css";

const FALLBACK_DEPARTMENTS = ["CEIT", "Civil", "EC", "EP", "Mech", "Architecture"];

export function ClientManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <ClientManagementContent canWrite={canAdminWrite(user)} />;
}

function ClientManagementContent({ canWrite }: { canWrite: boolean }) {
  const [teachers, setTeachers] = useState<AdminUserRow[]>([]);
  const [majors, setMajors] = useState<MajorOption[]>([]);
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [teacherName, setTeacherName] = useState("");
  const [teacherPassword, setTeacherPassword] = useState("");
  const [department, setDepartment] = useState("CEIT");
  const [accountStatus, setAccountStatus] = useState<"ACTIVE" | "PENDING" | "SUSPENDED">("ACTIVE");
  const [saving, setSaving] = useState(false);
  const [formNotice, setFormNotice] = useState("");
  const [formError, setFormError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<AdminUserRow | null>(null);

  useEffect(() => {
    let active = true;
    void listActiveMajors()
      .then((list) => {
        if (!active) return;
        setMajors(list);
        if (list.length > 0) {
          setDepartment((prev) =>
            FALLBACK_DEPARTMENTS.includes(prev) ? list[0].code : prev || list[0].code,
          );
        }
      })
      .catch(() => {
        // Fallback departments cover cases where majors are unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void listAdminUsers({ role: "STAFF" })
      .then((rows) => {
        if (!active) return;
        setTeachers(rows);
        setError("");
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Could not load teacher clients");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  const departmentOptions = useMemo(() => {
    const base = majors.length > 0 ? majors.map((m) => m.code) : FALLBACK_DEPARTMENTS;
    const set = new Set<string>(base);
    for (const t of teachers) {
      const dept = t.departmentName?.trim();
      if (dept) set.add(dept);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [majors, teachers]);

  const defaultDept = departmentOptions[0] ?? "CEIT";

  const filteredTeachers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return teachers.filter((t) => {
      const dept = t.departmentName ?? "";
      const matchesQuery =
        !query ||
        t.name.toLowerCase().includes(query) ||
        dept.toLowerCase().includes(query);
      const matchesDept = deptFilter === "ALL" || dept === deptFilter;
      return matchesQuery && matchesDept;
    });
  }, [teachers, search, deptFilter]);

  const teacherPage = paginateRows(filteredTeachers, page, TABLE_PAGE_SIZE);

  function resetForm() {
    setEditing(null);
    setTeacherName("");
    setTeacherPassword("");
    setDepartment(defaultDept);
    setAccountStatus("ACTIVE");
    setFormNotice("");
    setFormError("");
  }

  function startEdit(row: AdminUserRow) {
    setEditing(row);
    setTeacherName(row.name);
    setTeacherPassword("");
    setDepartment(row.departmentName ?? defaultDept);
    setAccountStatus(row.status);
    setFormNotice("");
    setFormError("");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite) {
      setFormError("Read-only admin accounts cannot modify teacher client records.");
      return;
    }
    const trimmedName = teacherName.trim();
    if (!trimmedName) {
      setFormError("Teacher name is required.");
      return;
    }
    if (!editing && teacherPassword.length < 6) {
      setFormError("Password is required and must be at least 6 characters.");
      return;
    }
    setSaving(true);
    setFormError("");
    setFormNotice("");
    try {
      if (editing) {
        await updateAdminUser(editing.id, {
          name: trimmedName,
          departmentName: department,
          status: accountStatus,
        });
        setFormNotice(`Updated ${trimmedName} (${department}).`);
        setEditing(null);
        setTeacherName("");
        setTeacherPassword("");
        setDepartment(defaultDept);
        setAccountStatus("ACTIVE");
      } else {
        await createAdminUser({
          role: "STAFF",
          name: trimmedName,
          departmentName: department,
          password: teacherPassword,
          status: accountStatus,
        });
        setFormNotice(`Created ${trimmedName} (${department}).`);
        setTeacherName("");
        setTeacherPassword("");
        setDepartment(defaultDept);
        setAccountStatus("ACTIVE");
      }
      setReload((n) => n + 1);
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Could not save teacher client");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    setFormError("");
    setError("");
    try {
      await deleteAdminUser(target.id);
      if (editing?.id === target.id) {
        resetForm();
      }
      setFormNotice(`Removed ${target.name}.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete teacher client");
    }
  }

  function statusLabel(status: AdminUserRow["status"]) {
    if (status === "ACTIVE") return "Active";
    if (status === "PENDING") return "Pending";
    return "Suspended";
  }

  return (
    <AdminLayout title="Client Management">
      <div className="cc-page-heading">
        <div>
          <h1>Client Management</h1>
          <p>Create, view, update, and remove department teacher client accounts.</p>
        </div>
      </div>

      <section aria-label="Teacher client filters" className="cm-filters">
        <div className="cm-search-wrap">
          <span className="cm-search-icon" aria-hidden="true">
            <IconSearch width={18} height={18} />
          </span>
          <input
            id="client-search"
            type="search"
            aria-label="Search teacher by name"
            placeholder="Search teacher by name..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <select
          id="dept-filter"
          aria-label="Filter by department"
          value={deptFilter}
          onChange={(e) => {
            setDeptFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="ALL">Department: All</option>
          {departmentOptions.map((dept) => (
            <option key={dept} value={dept}>
              {dept}
            </option>
          ))}
        </select>
      </section>

      {error && <ErrorState>{error}</ErrorState>}

      <div className="cm-split">
        <article className="cm-card">
          <div className="cm-card-head">
            <h2>Department Teachers</h2>
            <span className="cm-count">
              {filteredTeachers.length} {filteredTeachers.length === 1 ? "teacher" : "teachers"}
            </span>
          </div>

          {loading ? (
            <LoadingState>Loading department teachers…</LoadingState>
          ) : filteredTeachers.length === 0 ? (
            <EmptyState>No matching teacher clients found.</EmptyState>
          ) : (
            <>
            <div className="cm-table-wrap">
              <table className="cm-table" aria-label="Department teachers">
                <thead>
                  <tr>
                    <th>Teacher Name</th>
                    <th>Department</th>
                    <th>Status</th>
                    {canWrite && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {teacherPage.items.map((t) => (
                    <tr
                      key={t.id}
                      className={editing?.id === t.id ? "is-editing" : undefined}
                    >
                      <td className="cm-teacher-name">{t.name}</td>
                      <td className="cm-teacher-dept">{t.departmentName ?? "—"}</td>
                      <td>
                        <span className={`cm-status-pill is-${t.status.toLowerCase()}`}>
                          {statusLabel(t.status)}
                        </span>
                      </td>
                      {canWrite && (
                        <td>
                          <div className="cm-row-actions">
                            <button
                              type="button"
                              className="cm-action-btn"
                              aria-label={`Edit ${t.name}`}
                              onClick={() => startEdit(t)}
                            >
                              <IconEdit width={17} height={17} />
                            </button>
                            <button
                              type="button"
                              className="cm-action-btn is-danger"
                              aria-label={`Delete ${t.name}`}
                              onClick={() => setConfirmDelete(t)}
                            >
                              <IconDelete width={17} height={17} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={teacherPage.page}
              total={teacherPage.total}
              onPageChange={setPage}
              label="Department teachers pagination"
            />
            </>
          )}
        </article>

        <aside aria-label="Create or edit teacher client" className="cm-form-panel">
          <div className="cm-form-head">
            <h2>{editing ? "Edit Teacher Client" : "Add Teacher Client"}</h2>
            <button
              type="button"
              className="cm-close-btn"
              aria-label="Reset form"
              onClick={resetForm}
            >
              <IconClose width={18} height={18} />
            </button>
          </div>

          <form className="cm-form" onSubmit={(e) => void handleSave(e)}>
            <label className="cm-field">
              <span>Teacher Name</span>
              <input
                id="input-teacher-name"
                type="text"
                required
                maxLength={255}
                disabled={!canWrite}
                placeholder="e.g. Daw Aye Aye"
                value={teacherName}
                onChange={(e) => setTeacherName(e.target.value)}
              />
            </label>

            {!editing && (
              <label className="cm-field">
                <span>Password (min 6 chars)</span>
                <input
                  id="input-teacher-password"
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  disabled={!canWrite}
                  placeholder="Set portal password"
                  value={teacherPassword}
                  onChange={(e) => setTeacherPassword(e.target.value)}
                />
              </label>
            )}

            <label className="cm-field">
              <span>Department</span>
              <select
                id="input-teacher-dept"
                required
                disabled={!canWrite}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              >
                {departmentOptions.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </label>

            <label className="cm-field">
              <span>Account Status</span>
              <select
                id="input-teacher-status"
                disabled={!canWrite}
                value={accountStatus}
                onChange={(e) =>
                  setAccountStatus(e.target.value as "ACTIVE" | "PENDING" | "SUSPENDED")
                }
              >
                <option value="ACTIVE">Active</option>
                <option value="PENDING">Pending</option>
                {editing?.status === "SUSPENDED" && (
                  <option value="SUSPENDED">Suspended</option>
                )}
              </select>
            </label>

            {!canWrite && (
              <p className="cm-form-note">
                Read-only admin session — teacher client records cannot be modified.
              </p>
            )}

            {formError && <ErrorState>{formError}</ErrorState>}
            {formNotice && (
              <p className="cc-feedback" role="status">
                {formNotice}
              </p>
            )}

            <div className="cm-form-actions">
              <button
                type="button"
                className="cc-secondary"
                disabled={!canWrite || saving}
                onClick={resetForm}
              >
                Clear
              </button>
              <button
                type="submit"
                className="cc-primary"
                disabled={!canWrite || saving}
              >
                {saving ? "Saving…" : editing ? "Update Client" : "Create Client"}
              </button>
            </div>
          </form>
        </aside>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title="Delete teacher client"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => void handleDelete()}
        >
          Remove <strong>{confirmDelete.name}</strong>
          {confirmDelete.departmentName ? ` (${confirmDelete.departmentName})` : ""}?
          Accounts with recorded voting participation cannot be deleted.
        </ConfirmDialog>
      )}
    </AdminLayout>
  );
}
