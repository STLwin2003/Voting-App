import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
  TablePagination,
} from "./AdminControls";
import { paginateRows, TABLE_PAGE_SIZE } from "./pagination";
import { CustomSelect } from "../ui/CustomSelect";
import {
  IconCheck,
  IconDelete,
  IconSearch,
  IconUpload,
} from "../icons/StitchIcons";
import {
  confirmStudentRosterCsv,
  deleteStudentRosterRecord,
  listStudentRoster,
  previewStudentRosterCsv,
  updateStudentRosterStatus,
  type StudentRosterCsvPreview,
  type StudentRosterRow,
  type StudentRosterStats,
} from "../../services/student-roster";
import type { MajorOption } from "../../types/auth";

export function StudentRosterPanel({
  isSuperAdmin,
  majors,
  onImported,
}: {
  isSuperAdmin: boolean;
  majors: MajorOption[];
  onImported?: () => void;
}) {
  const [rows, setRows] = useState<StudentRosterRow[]>([]);
  const [stats, setStats] = useState<StudentRosterStats>({
    total: 0,
    active: 0,
    disabled: 0,
    registered: 0,
    unregistered: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  const [search, setSearch] = useState("");
  const [majorFilter, setMajorFilter] = useState("ALL");
  const [registeredFilter, setRegisteredFilter] = useState<"ALL" | "REGISTERED" | "UNREGISTERED">("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "DISABLED">("ALL");
  const [page, setPage] = useState(1);

  const [csvInputKey, setCsvInputKey] = useState(0);
  const [csvBusy, setCsvBusy] = useState(false);
  const [preview, setPreview] = useState<StudentRosterCsvPreview | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudentRosterRow | null>(null);

  useEffect(() => {
    let active = true;
    void listStudentRoster()
      .then((data) => {
        if (!active) return;
        setRows(data.students);
        setStats(data.stats);
        setError("");
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Could not load student roster");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (majorFilter !== "ALL" && r.majorId !== majorFilter) return false;
      if (registeredFilter === "REGISTERED" && !r.isRegistered) return false;
      if (registeredFilter === "UNREGISTERED" && r.isRegistered) return false;
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (q) {
        const haystacks = [r.rollNumber, r.name, r.email ?? "", r.majorCode, r.majorName];
        if (!haystacks.some((val) => val.toLowerCase().includes(q))) return false;
      }
      return true;
    });
  }, [rows, search, majorFilter, registeredFilter, statusFilter]);

  const paged = paginateRows(filtered, page, TABLE_PAGE_SIZE);

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setCsvBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await previewStudentRosterCsv(file);
      setPreview(result);
    } catch (cause) {
      setPreview(null);
      setError(cause instanceof Error ? cause.message : "Could not preview student CSV");
    } finally {
      setCsvBusy(false);
      setCsvInputKey((k) => k + 1);
    }
  }

  async function handleConfirmImport() {
    if (!preview?.batchId || csvBusy) return;
    setCsvBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await confirmStudentRosterCsv(preview.batchId);
      setNotice(
        `Imported ${res.importedCount} student record${res.importedCount === 1 ? "" : "s"} from ${res.filename}` +
          (res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicates skipped).` : "."),
      );
      setPreview(null);
      setReload((n) => n + 1);
      onImported?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm roster import");
    } finally {
      setCsvBusy(false);
    }
  }

  async function handleToggleStatus(row: StudentRosterRow) {
    const nextStatus = row.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    setError("");
    setNotice("");
    try {
      await updateStudentRosterStatus(row.id, nextStatus);
      setNotice(`${row.rollNumber} is now ${nextStatus === "ACTIVE" ? "Active" : "Disabled"}.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update roster status");
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setError("");
    setNotice("");
    try {
      await deleteStudentRosterRecord(target.id);
      setNotice(`Deleted roster record ${target.rollNumber}.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete roster record");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section aria-label="Roster summary" className="cc-dashboard-stats st-student-stats">
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Imported Records</h2>
          </div>
          <div>
            <strong className="st-kpi-num">{stats.total}</strong>
            <p>{stats.active} active · {stats.disabled} disabled</p>
          </div>
        </article>
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Claimed Accounts</h2>
          </div>
          <div>
            <strong className="st-kpi-num">{stats.registered}</strong>
            <p>{stats.unregistered} not yet registered</p>
          </div>
        </article>
      </section>

      {isSuperAdmin && (
        <section className="cc-content-card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Import Official Student Roster (CSV)</h2>
              <p style={{ margin: "4px 0 0", fontSize: 13, color: "#5f6e84" }}>
                Required columns: <code>Roll No.</code> and <code>Name</code>. Optional: <code>Major</code>,{" "}
                <code>Email</code>, <code>Year</code>. Self-registration checks against this roster.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <label className="cc-primary" style={{ cursor: csvBusy ? "not-allowed" : "pointer", opacity: csvBusy ? 0.6 : 1 }}>
                <IconUpload width={16} height={16} />
                <span>{csvBusy ? "Processing…" : "Upload Student CSV"}</span>
                <input
                  key={csvInputKey}
                  type="file"
                  accept=".csv,text/csv"
                  disabled={csvBusy}
                  style={{ display: "none" }}
                  onChange={(e) => void handleFileSelect(e)}
                />
              </label>
            </div>
          </div>

          {preview && (
            <div style={{ border: "1px solid #cbd5e1", borderRadius: 12, padding: 14, background: "#f8fafc", display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div style={{ fontSize: 13 }}>
                  <strong>{preview.filename}</strong> · {preview.totalRows} row{preview.totalRows === 1 ? "" : "s"} ·{" "}
                  <span style={{ color: "#005236", fontWeight: 600 }}>{preview.validRows} valid</span> ·{" "}
                  <span style={{ color: preview.invalidRows > 0 ? "#ba1a1a" : "#5f6e84", fontWeight: 600 }}>
                    {preview.invalidRows} invalid
                  </span>
                  {preview.duplicateRows > 0 ? ` (${preview.duplicateRows} duplicate)` : ""}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="cc-secondary" disabled={csvBusy} onClick={() => setPreview(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="cc-primary"
                    disabled={csvBusy || !preview.batchId || preview.validRows === 0}
                    onClick={() => void handleConfirmImport()}
                  >
                    <IconCheck width={16} height={16} />
                    <span>{csvBusy ? "Importing…" : `Import ${preview.validRows} Valid`}</span>
                  </button>
                </div>
              </div>

              <DataTable label="Student CSV preview">
                <thead>
                  <tr>
                    <th style={{ padding: "8px 6px" }}>Row</th>
                    <th style={{ padding: "8px 6px" }}>Roll No.</th>
                    <th style={{ padding: "8px 6px" }}>Name</th>
                    <th style={{ padding: "8px 6px" }}>Major</th>
                    <th style={{ padding: "8px 6px" }}>Email</th>
                    <th style={{ padding: "8px 6px" }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 50).map((row) => (
                    <tr key={`${row.rowNumber}-${row.rollNumber}`}>
                      <td className="cc-tabular" style={{ padding: "8px 6px", fontSize: 12 }}>{row.rowNumber}</td>
                      <td className="cc-tabular" style={{ padding: "8px 6px", fontSize: 12 }}>{row.rollNumber || "—"}</td>
                      <td style={{ padding: "8px 6px", fontSize: 12 }}>{row.name || "—"}</td>
                      <td style={{ padding: "8px 6px", fontSize: 12 }}>{row.major}</td>
                      <td style={{ padding: "8px 6px", fontSize: 12 }}>{row.email || "—"}</td>
                      <td style={{ padding: "8px 6px", fontSize: 12 }}>
                        {row.valid ? (
                          <span className="cc-badge is-active"><span aria-hidden="true" />Valid</span>
                        ) : (
                          <span style={{ color: "#ba1a1a", fontWeight: 500 }}>
                            {row.errors.join("; ")}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {preview.rows.length > 50 && (
                <small style={{ color: "#5f6e84" }}>
                  Showing first 50 of {preview.rows.length} rows. All {preview.validRows} valid rows will be imported.
                </small>
              )}
            </div>
          )}
        </section>
      )}

      <section className="cc-content-card st-student-filters" aria-label="Roster filters">
        <div className="cm-search-wrap">
          <span className="cm-search-icon" aria-hidden="true">
            <IconSearch width={18} height={18} />
          </span>
          <input
            type="search"
            aria-label="Search roster"
            placeholder="Search roll no., name, or email..."
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
          />
        </div>
        <CustomSelect
          aria-label="Filter roster by major"
          value={majorFilter}
          menuMinWidth={240}
          onChange={(nextMajor) => {
            setMajorFilter(nextMajor);
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Major: All" },
            ...majors.map((m) => ({
              value: m.id,
              label: `${m.code} — ${m.name}`,
              triggerLabel: m.code,
            })),
          ]}
        />
        <CustomSelect
          aria-label="Filter roster by registration"
          value={registeredFilter}
          onChange={(next) => {
            setRegisteredFilter(next as "ALL" | "REGISTERED" | "UNREGISTERED");
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Account: All" },
            { value: "REGISTERED", label: "Registered" },
            { value: "UNREGISTERED", label: "Unregistered" },
          ]}
        />
        <CustomSelect
          aria-label="Filter roster by status"
          value={statusFilter}
          onChange={(next) => {
            setStatusFilter(next as "ALL" | "ACTIVE" | "DISABLED");
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Status: All" },
            { value: "ACTIVE", label: "Active" },
            { value: "DISABLED", label: "Disabled" },
          ]}
        />
      </section>

      {error && <ErrorState>{error}</ErrorState>}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {loading ? (
        <LoadingState>Loading student roster…</LoadingState>
      ) : (
        <section className="cc-content-card" style={{ padding: 16 }}>
          {filtered.length === 0 ? (
            <EmptyState>
              {rows.length === 0
                ? "No student roster records imported yet. Upload a CSV above to enable self-registration verification."
                : "No roster records match these filters."}
            </EmptyState>
          ) : (
            <>
              <DataTable label="Imported student roster">
                <thead>
                  <tr>
                    <th style={{ padding: "10px 6px" }}>Roll No.</th>
                    <th style={{ padding: "10px 6px" }}>Student</th>
                    <th style={{ padding: "10px 6px" }}>Major</th>
                    <th style={{ padding: "10px 6px" }}>Registration</th>
                    <th style={{ padding: "10px 6px" }}>Roster Status</th>
                    {isSuperAdmin && (
                      <th style={{ padding: "10px 6px", textAlign: "right" }}>Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map((row) => (
                    <tr key={row.id}>
                      <td className="cc-tabular" style={{ padding: "12px 6px", fontWeight: 600, fontSize: 13 }}>
                        {row.rollNumber}
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <strong style={{ display: "block" }}>{row.name}</strong>
                        <small style={{ color: "#5f6e84", fontSize: 12 }}>
                          {row.email ?? "Any email allowed on signup"}
                        </small>
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <span className="cc-code is-navy">{row.majorCode}</span>
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <span className={`cc-badge ${row.isRegistered ? "is-active" : "is-pending"}`}>
                          <span aria-hidden="true" />
                          {row.isRegistered ? "Registered" : "Pending"}
                        </span>
                      </td>
                      <td style={{ padding: "12px 6px" }}>
                        <StatusBadge status={row.status === "ACTIVE" ? "ACTIVE" : "SUSPENDED"} />
                      </td>
                      {isSuperAdmin && (
                        <td style={{ padding: "12px 6px" }}>
                          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6 }}>
                            <button
                              type="button"
                              role="switch"
                              className="st-switch"
                              aria-checked={row.status === "ACTIVE"}
                              aria-label={`Toggle roster eligibility for ${row.rollNumber}`}
                              onClick={() => void handleToggleStatus(row)}
                            >
                              <span className="st-switch-thumb">
                                {row.status === "ACTIVE" && <IconCheck width={11} height={11} />}
                              </span>
                            </button>
                            {!row.isRegistered && (
                              <button
                                type="button"
                                className="st-icon-btn is-danger"
                                style={{ width: 32, height: 32 }}
                                aria-label={`Delete roster record ${row.rollNumber}`}
                                onClick={() => setDeleteTarget(row)}
                              >
                                <IconDelete width={15} height={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              <TablePagination
                page={paged.page}
                total={paged.total}
                onPageChange={setPage}
                label="Student roster pagination"
              />
            </>
          )}
        </section>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete roster record"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void handleDelete()}
        >
          Remove <strong>{deleteTarget.rollNumber}</strong> ({deleteTarget.name}) from the imported
          student roster? They will no longer be able to self-register unless re-imported.
        </ConfirmDialog>
      )}
    </div>
  );
}
