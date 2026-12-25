import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  TablePagination,
} from "../components/admin/AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "../components/admin/pagination";
import { CustomSelect } from "../components/ui/CustomSelect";
import {
  IconClose,
  IconDelete,
  IconEdit,
  IconSearch,
  IconUpload,
} from "../components/icons/StitchIcons";
import {
  canAdminWrite,
  getAccessToken,
  getAuthenticatedUser,
} from "../services/auth";
import {
  confirmTeacherCsv,
  createAdminUser,
  deleteAdminUser,
  listAdminUsers,
  previewTeacherCsv,
  updateAdminUser,
  type AdminUserRow,
  type TeacherCsvPreview,
} from "../services/users";
import "./admin-pages-redesign.css";

export function ClientManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <ClientManagementContent canWrite={canAdminWrite(user)} />;
}

function ClientManagementContent({ canWrite }: { canWrite: boolean }) {
  const [teachers, setTeachers] = useState<AdminUserRow[]>([]);
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [teacherName, setTeacherName] = useState("");
  const [department, setDepartment] = useState("");
  const [accountStatus, setAccountStatus] = useState<"ACTIVE" | "PENDING" | "SUSPENDED">("ACTIVE");
  const [saving, setSaving] = useState(false);
  const [formNotice, setFormNotice] = useState("");
  const [formError, setFormError] = useState("");
  const [pageNotice, setPageNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<AdminUserRow | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importConfirming, setImportConfirming] = useState(false);
  const [importError, setImportError] = useState("");
  const [importPreview, setImportPreview] = useState<TeacherCsvPreview | null>(null);
  const [importInputKey, setImportInputKey] = useState(0);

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
    const set = new Set<string>();
    for (const t of teachers) {
      const dept = t.departmentName?.trim();
      if (dept) set.add(dept);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [teachers]);

  const defaultDept = departmentOptions[0] ?? "";
  const activeDeptFilter =
    deptFilter === "ALL" || departmentOptions.includes(deptFilter) ? deptFilter : "ALL";
  const resolvedDepartment =
    departmentOptions.length > 0 && !departmentOptions.includes(department)
      ? defaultDept
      : department;

  const filteredTeachers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return teachers.filter((t) => {
      const dept = t.departmentName?.trim() ?? "";
      const matchesQuery =
        !query ||
        t.name.toLowerCase().includes(query) ||
        dept.toLowerCase().includes(query);
      const matchesDept = activeDeptFilter === "ALL" || dept === activeDeptFilter;
      return matchesQuery && matchesDept;
    });
  }, [teachers, search, activeDeptFilter]);

  const teacherPage = paginateRows(filteredTeachers, page, TABLE_PAGE_SIZE);

  function resetForm() {
    setEditing(null);
    setTeacherName("");
    setDepartment(defaultDept);
    setAccountStatus("ACTIVE");
    setFormNotice("");
    setFormError("");
  }

  function startEdit(row: AdminUserRow) {
    setEditing(row);
    setTeacherName(row.name);
    setDepartment(row.departmentName ?? defaultDept);
    setAccountStatus(row.status);
    setFormNotice("");
    setFormError("");
  }

  function openImportDrawer() {
    setImportError("");
    setImportPreview(null);
    setImportInputKey((k) => k + 1);
    setImportOpen(true);
  }

  function closeImportDrawer() {
    if (importBusy || importConfirming) return;
    setImportOpen(false);
    setImportError("");
    setImportPreview(null);
  }

  async function handleCsvSelected(file: File | undefined) {
    if (!file) return;
    setImportBusy(true);
    setImportError("");
    setImportPreview(null);
    try {
      const preview = await previewTeacherCsv(file);
      setImportPreview(preview);
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : "Could not read CSV file");
    } finally {
      setImportBusy(false);
      setImportInputKey((k) => k + 1);
    }
  }

  async function handleConfirmImport() {
    if (!importPreview || !importPreview.batchId || importConfirming) return;
    setImportConfirming(true);
    setImportError("");
    setError("");
    setPageNotice("");
    try {
      const result = await confirmTeacherCsv(importPreview.batchId);
      setPageNotice(
        `Imported ${result.importedCount} teacher${result.importedCount === 1 ? "" : "s"}` +
          (result.skippedCount > 0 ? ` (${result.skippedCount} duplicate${result.skippedCount === 1 ? "" : "s"} skipped).` : "."),
      );
      setImportOpen(false);
      setImportPreview(null);
      setReload((n) => n + 1);
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : "Could not import teachers");
    } finally {
      setImportConfirming(false);
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite) {
      setFormError("Read-only admin accounts cannot modify teacher client records.");
      return;
    }
    const trimmedName = teacherName.trim();
    const trimmedDept = (departmentOptions.length > 0 ? resolvedDepartment : department).trim();
    if (!trimmedName) {
      setFormError("Teacher name is required.");
      return;
    }
    if (!trimmedDept) {
      setFormError("Department is required.");
      return;
    }
    setSaving(true);
    setFormError("");
    setFormNotice("");
    setPageNotice("");
    try {
      if (editing) {
        await updateAdminUser(editing.id, {
          name: trimmedName,
          departmentName: trimmedDept,
          status: accountStatus,
        });
        setFormNotice(`Updated ${trimmedName} (${trimmedDept}).`);
        setEditing(null);
        setTeacherName("");
        setDepartment(defaultDept);
        setAccountStatus("ACTIVE");
      } else {
        await createAdminUser({
          role: "STAFF",
          name: trimmedName,
          departmentName: trimmedDept,
          status: accountStatus,
        });
        setFormNotice(`Created ${trimmedName} (${trimmedDept}).`);
        setTeacherName("");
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
        {canWrite && (
          <button type="button" className="cc-primary" onClick={openImportDrawer}>
            <IconUpload width={18} height={18} />
            <span>Import CSV</span>
          </button>
        )}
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
        <CustomSelect
          id="dept-filter"
          aria-label="Filter by department"
          value={activeDeptFilter}
          onChange={(nextDept) => {
            setDeptFilter(nextDept);
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Department: All" },
            ...departmentOptions.map((dept) => ({
              value: dept,
              label: dept,
            })),
          ]}
        />
      </section>

      {error && <ErrorState>{error}</ErrorState>}
      {pageNotice && (
        <p className="cc-feedback" role="status">
          {pageNotice}
        </p>
      )}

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

            <label className="cm-field">
              <span>Department</span>
              {departmentOptions.length > 0 ? (
                <CustomSelect
                  id="input-teacher-dept"
                  disabled={!canWrite}
                  value={resolvedDepartment}
                  onChange={(nextDept) => setDepartment(nextDept)}
                  options={departmentOptions.map((dept) => ({
                    value: dept,
                    label: dept,
                  }))}
                />
              ) : (
                <input
                  id="input-teacher-dept"
                  type="text"
                  required
                  maxLength={255}
                  disabled={!canWrite}
                  placeholder="e.g. Computer Engineering and Information Technology"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                />
              )}
            </label>

            <label className="cm-field">
              <span>Account Status</span>
              <CustomSelect
                id="input-teacher-status"
                disabled={!canWrite}
                value={accountStatus}
                onChange={(next) =>
                  setAccountStatus(next as "ACTIVE" | "PENDING" | "SUSPENDED")
                }
                options={[
                  { value: "ACTIVE", label: "Active" },
                  { value: "PENDING", label: "Pending" },
                  ...(editing?.status === "SUSPENDED"
                    ? [{ value: "SUSPENDED", label: "Suspended" }]
                    : []),
                ]}
              />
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

      {importOpen && (
        <FormDrawer title="Import Teachers CSV" onClose={closeImportDrawer}>
          <div className="st-drawer-body">
            <label className={`cm-upload-zone${importBusy || importConfirming ? " is-disabled" : ""}`}>
              <input
                key={importInputKey}
                type="file"
                accept=".csv,text/csv"
                disabled={importBusy || importConfirming}
                onChange={(e) => void handleCsvSelected(e.currentTarget.files?.[0])}
              />
              <IconUpload width={22} height={22} />
              <strong>{importBusy ? "Reading CSV…" : "Upload Teachers CSV"}</strong>
              <small>
                {importPreview ? importPreview.filename : "Columns: Name, Department"}
              </small>
            </label>

            {importError && <ErrorState>{importError}</ErrorState>}

            {importPreview && (
              <>
                <div className="cm-preview-stats">
                  <span className="cm-status-pill is-active">
                    {importPreview.validRows} Ready
                  </span>
                  {importPreview.duplicateRows > 0 && (
                    <span className="cm-status-pill is-pending">
                      {importPreview.duplicateRows} Duplicate
                    </span>
                  )}
                  {importPreview.invalidRows > 0 && (
                    <span className="cm-status-pill is-suspended">
                      {importPreview.invalidRows} Invalid
                    </span>
                  )}
                </div>

                {importPreview.rows.length > 0 && (
                  <div className="cm-preview-wrap">
                    <table className="cm-table cm-preview-table" aria-label="Teacher CSV preview">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Name</th>
                          <th>Department</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importPreview.rows.map((row) => (
                          <tr key={`${row.rowNumber}-${row.name}`}>
                            <td className="cc-tabular">{row.rowNumber}</td>
                            <td>{row.name || "—"}</td>
                            <td className="cm-teacher-dept">{row.departmentName || "—"}</td>
                            <td>
                              {row.valid ? (
                                <span className="cm-status-pill is-active">Ready</span>
                              ) : row.duplicate ? (
                                <span
                                  className="cm-status-pill is-pending"
                                  title={row.errors.join("; ")}
                                >
                                  Duplicate
                                </span>
                              ) : (
                                <span
                                  className="cm-status-pill is-suspended"
                                  title={row.errors.join("; ")}
                                >
                                  Invalid
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            <div className="cm-form-actions">
              <button
                type="button"
                className="cc-secondary"
                disabled={importBusy || importConfirming}
                onClick={closeImportDrawer}
              >
                Cancel
              </button>
              <button
                type="button"
                className="cc-primary"
                disabled={
                  importBusy ||
                  importConfirming ||
                  !importPreview ||
                  importPreview.validRows === 0
                }
                onClick={() => void handleConfirmImport()}
              >
                {importConfirming
                  ? "Importing…"
                  : importPreview && importPreview.validRows > 0
                    ? `Import ${importPreview.validRows} Teacher${importPreview.validRows === 1 ? "" : "s"}`
                    : "Import Teachers"}
              </button>
            </div>
          </div>
        </FormDrawer>
      )}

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
