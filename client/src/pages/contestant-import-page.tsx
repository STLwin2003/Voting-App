import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog, DataTable, EmptyState, ErrorState, FormDrawer, LoadingState,
} from "../components/admin/AdminControls";
import { CustomSelect } from "../components/ui/CustomSelect";
import { canAdminWrite, getAccessToken, getAuthenticatedUser } from "../services/auth";
import { confirmContestantImport, listContestants, previewContestantCsv } from "../services/contestants";
import { listManagedMajors } from "../services/majors";
import type { ContestantCategory, ContestantImportPreview, ContestantRecord } from "../types/contestants";
import type { ManagedMajor } from "../types/major-management";
import "./contestant-import-page.css";

const pageSize = 20;
const previewPageSize = 25;
const maxFileBytes = 2 * 1024 * 1024;

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

function fileError(file: File): string {
  if (!file.name.toLowerCase().endsWith(".csv")) return "Choose a file with the .csv extension.";
  if (file.size > maxFileBytes) return "CSV files must be 2 MB or smaller.";
  if (file.size === 0) return "The CSV file is empty.";
  return "";
}

function CategoryBadge({ category }: { category: ContestantCategory }) {
  return <span className={`cc-category-badge is-${category.toLowerCase()}`}>{category === "KING" ? "King" : "Queen"}</span>;
}

async function loadMajors(): Promise<ManagedMajor[]> {
  const first = await listManagedMajors({ page: 1, pageSize: 100, search: "", status: "all" });
  const majors = [...first.majors];
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    const result = await listManagedMajors({ page, pageSize: 100, search: "", status: "all" });
    majors.push(...result.majors);
  }
  return majors;
}

async function loadContestants(page: number, search: string, category: "all" | ContestantCategory, majorId: string) {
  if (!majorId) return listContestants({ page, pageSize, search, category });
  // The existing API has no major parameter. Filter across all matching pages before paginating.
  const first = await listContestants({ page: 1, pageSize: 100, search, category });
  const matching = first.contestants.filter((item) => item.majorId === majorId);
  for (let next = 2; next <= first.pagination.totalPages; next += 1) {
    const result = await listContestants({ page: next, pageSize: 100, search, category });
    matching.push(...result.contestants.filter((item) => item.majorId === majorId));
  }
  return {
    contestants: matching.slice((page - 1) * pageSize, page * pageSize),
    pagination: { page, pageSize, total: matching.length, totalPages: Math.ceil(matching.length / pageSize) },
  };
}

export function ContestantImportPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <ContestantManagement canWrite={canAdminWrite(user)} />;
}

function ContestantManagement({ canWrite }: { canWrite: boolean }) {
  const [majors, setMajors] = useState<ManagedMajor[]>([]);
  const [majorError, setMajorError] = useState("");
  const [contestants, setContestants] = useState<ContestantRecord[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | ContestantCategory>("all");
  const [majorId, setMajorId] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);

  const [importOpen, setImportOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File>();
  const [fileInputKey, setFileInputKey] = useState(0);
  const [preview, setPreview] = useState<ContestantImportPreview>();
  const [previewPage, setPreviewPage] = useState(1);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const importGuard = useRef(false);
  const [uploadError, setUploadError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    let current = true;
    void loadMajors().then((result) => { if (current) setMajors(result); })
      .catch((error: unknown) => { if (current) setMajorError(getErrorMessage(error)); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    void loadContestants(page, search, category, majorId).then((result) => {
      if (!current) return;
      setContestants(result.contestants);
      setTotal(result.pagination.total);
      setTotalPages(result.pagination.totalPages);
      setListError("");
    }).catch((error: unknown) => {
      if (current) setListError(getErrorMessage(error));
    }).finally(() => { if (current) setListLoading(false); });
    return () => { current = false; };
  }, [page, search, category, majorId, reloadCount]);

  function clearFilters() {
    setSearchInput(""); setSearch(""); setCategory("all"); setMajorId("");
    setPage(1); setListLoading(true); setReloadCount((value) => value + 1);
  }

  function resetUpload() {
    setSelectedFile(undefined); setPreview(undefined); setPreviewPage(1);
    setFileInputKey((value) => value + 1); setUploadError("");
  }

  function selectFile(file: File | undefined) {
    setSelectedFile(file); setPreview(undefined); setPreviewPage(1);
    setUploadError(file ? fileError(file) : "");
  }

  async function handlePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile || fileError(selectedFile) || previewing || importing) return;
    setUploadError(""); setPreviewing(true); setPreview(undefined); setPreviewPage(1);
    try { setPreview(await previewContestantCsv(selectedFile)); }
    catch (error: unknown) { setUploadError(getErrorMessage(error)); }
    finally { setPreviewing(false); }
  }

  async function handleConfirmImport() {
    if (importGuard.current || !preview?.batchId || preview.validRows === 0) return;
    importGuard.current = true;
    setConfirmOpen(false); setImporting(true); setUploadError("");
    try {
      const count = await confirmContestantImport(preview.batchId);
      setSuccessMessage(`Import complete. ${count} ${count === 1 ? "contestant" : "contestants"} added.`);
      resetUpload(); setImportOpen(false); clearFilters();
    } catch (error: unknown) {
      setUploadError(getErrorMessage(error)); setPreview(undefined);
    } finally { setImporting(false); importGuard.current = false; }
  }

  const previewPages = Math.ceil((preview?.rows.length ?? 0) / previewPageSize);
  const visiblePreview = preview?.rows.slice((previewPage - 1) * previewPageSize, previewPage * previewPageSize) ?? [];

  return <AdminLayout title="Contestants">
    <div className="cc-page-heading">
      <div><p className="cc-eyebrow">Election roster</p><h1>Contestants</h1>
        <p>Review the contestant roster and import records from CSV.</p></div>
      {canWrite && (
        <button className="cc-primary" type="button" onClick={() => {
          setSuccessMessage(""); setImportOpen(true);
        }}>Import CSV</button>
      )}
    </div>
    {successMessage && <p className="cc-feedback" role="status">{successMessage}</p>}
    <section className="cc-content-card cc-contestants" aria-label="Contestant roster">
      <div className="cc-list-toolbar"><div><h2>Contestant list</h2>
        <p>{total} {total === 1 ? "contestant" : "contestants"}</p></div></div>
      <div className="cc-contestant-filters">
        <form className="cc-search" role="search" onSubmit={(event) => {
          event.preventDefault(); setSearch(searchInput.trim()); setPage(1);
          setListLoading(true); setReloadCount((value) => value + 1);
        }}>
          <label className="visually-hidden" htmlFor="contestant-search">Search contestants</label>
          <input id="contestant-search" placeholder="Search name or bib number" maxLength={100}
            value={searchInput} onChange={(event) => setSearchInput(event.target.value)} />
          <button className="cc-secondary" type="submit">Search</button>
        </form>
        <label>Major<CustomSelect aria-label="Major" menuMinWidth={220} value={majorId} onChange={(nextMajorId) => {
          setMajorId(nextMajorId); setPage(1); setListLoading(true);
        }} options={[
          { value: "", label: "All majors" },
          ...majors.map((major) => ({
            value: major.id,
            label: `${major.code} — ${major.name}${major.isActive ? "" : " (inactive)"}`,
          })),
        ]} /></label>
        <label>Category<CustomSelect aria-label="Category" menuMinWidth={170} value={category} onChange={(next) => {
          setCategory(next as "all" | ContestantCategory); setPage(1); setListLoading(true);
        }} options={[
          { value: "all", label: "All categories" },
          { value: "KING", label: "King" },
          { value: "QUEEN", label: "Queen" },
        ]} /></label>
        <button className="cc-secondary" type="button" onClick={clearFilters}>Clear filters</button>
      </div>
      {majorError && <ErrorState>Could not load major filters. {majorError}</ErrorState>}
      {listLoading ? <LoadingState>Loading contestants…</LoadingState>
        : listError ? <ErrorState>{listError}</ErrorState>
        : !contestants.length ? <EmptyState>No contestants match your filters.</EmptyState>
        : <>
          <div className="cc-contestant-desktop"><DataTable label="Contestants">
            <thead><tr><th scope="col">Candidate</th><th scope="col">Bib number</th><th scope="col">Major</th>
              <th scope="col">Category</th><th scope="col">Created</th></tr></thead>
            <tbody>{contestants.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td>
              <td><span className="cc-code">{item.bibNumber}</span></td><td>{item.majorName}</td>
              <td><CategoryBadge category={item.category} /></td><td>{new Date(item.createdAt).toLocaleDateString()}</td></tr>)}</tbody>
          </DataTable></div>
          <div className="cc-contestant-mobile">{contestants.map((item) => <article className="cc-major-card" key={item.id}>
            <div className="cc-card-top"><span className="cc-code">{item.bibNumber}</span><CategoryBadge category={item.category} /></div>
            <h3>{item.name}</h3><p>{item.majorName}</p><small>Created {new Date(item.createdAt).toLocaleDateString()}</small>
          </article>)}</div>
        </>}
      {total > pageSize && <footer className="cc-pagination"><span>Page {totalPages ? page : 0} of {totalPages}</span><div>
        <button className="cc-secondary" type="button" disabled={page <= 1 || listLoading}
          onClick={() => { setListLoading(true); setPage((value) => value - 1); }}>Previous</button>
        <button className="cc-secondary" type="button" disabled={page >= totalPages || listLoading}
          onClick={() => { setListLoading(true); setPage((value) => value + 1); }}>Next</button>
      </div></footer>}
    </section>
    {canWrite && importOpen && <FormDrawer title="Import contestants" onClose={() => {
      if (!previewing && !importing) { setImportOpen(false); resetUpload(); }
    }}>
      <div className="cc-import-panel">
        <p className="cc-import-help">Upload a UTF-8 CSV with columns <code>bib_number, name, major, category</code>. Use an active major name or code and KING or QUEEN. Maximum 2 MB.</p>
        <form className="cc-form" onSubmit={(event) => void handlePreview(event)}>
          <label>1. Select CSV file<input key={fileInputKey} type="file" accept=".csv,text/csv,application/vnd.ms-excel"
            disabled={previewing || importing} onChange={(event) => selectFile(event.currentTarget.files?.[0])} /></label>
          {selectedFile && <p className="cc-import-help">Selected file: <strong>{selectedFile.name}</strong></p>}
          <button className="cc-primary" type="submit" disabled={!selectedFile || Boolean(fileError(selectedFile)) || previewing || importing}>
            {previewing ? "Validating CSV…" : "Preview import"}</button>
        </form>
        {uploadError && <ErrorState>{uploadError}</ErrorState>}
        {preview && <section className="cc-import-preview" aria-label="Import preview">
          <h3>2. Review preview</h3>
          <div className="cc-import-summary">
            <div><strong>{preview.totalRows}</strong><span>Total</span></div>
            <div><strong>{preview.validRows}</strong><span>Valid</span></div>
            <div><strong>{preview.invalidRows}</strong><span>Invalid</span></div>
            <div><strong>{preview.duplicateRows}</strong><span>Duplicates</span></div>
          </div>
          {preview.invalidRows > 0 && <p className="cc-import-help">Invalid and duplicate rows will be excluded.</p>}
          <div className="cc-preview-rows">{visiblePreview.map((row) => <article key={row.rowNumber}
            className={`cc-preview-row ${row.valid ? "is-valid" : "is-invalid"}`}>
            <strong>Row {row.rowNumber} · {row.valid ? "Valid" : row.duplicate ? "Duplicate" : "Invalid"}</strong>
            <p>{row.name || "—"} · Bib {row.bibNumber || "—"}</p>
            <p>{row.major || "—"} · {row.category || "—"}</p>
            {row.errors.length > 0 && <ul>{row.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>}
          </article>)}</div>
          {previewPages > 1 && <div className="cc-pagination"><span>Preview page {previewPage} of {previewPages}</span><div>
            <button className="cc-secondary" type="button" disabled={previewPage <= 1} onClick={() => setPreviewPage((value) => value - 1)}>Previous</button>
            <button className="cc-secondary" type="button" disabled={previewPage >= previewPages} onClick={() => setPreviewPage((value) => value + 1)}>Next</button>
          </div></div>}
          {preview.batchId && preview.validRows > 0 && <button className="cc-primary" type="button" disabled={importing}
            onClick={() => setConfirmOpen(true)}>{importing ? "Importing…" : `Confirm import of ${preview.validRows} records`}</button>}
        </section>}
      </div>
    </FormDrawer>}
    {confirmOpen && preview && <ConfirmDialog title="Confirm contestant import" onCancel={() => setConfirmOpen(false)}
      onConfirm={() => void handleConfirmImport()}>
      Import {preview.validRows} valid records? {preview.invalidRows} invalid rows will be excluded.
    </ConfirmDialog>}
  </AdminLayout>;
}
