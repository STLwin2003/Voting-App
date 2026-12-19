import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  confirmContestantImport,
  listContestants,
  previewContestantCsv,
} from "../services/contestants";
import type {
  ContestantImportPreview,
  ContestantRecord,
} from "../types/contestants";

const pageSize = 10;
const maxFileBytes = 2 * 1024 * 1024;

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

export function ContestantImportPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
    return <Navigate replace to="/" />;
  }
  return <ContestantImportContent />;
}

function ContestantImportContent() {
  const [selectedFile, setSelectedFile] = useState<File | undefined>();
  const [fileInputKey, setFileInputKey] = useState(0);
  const [preview, setPreview] = useState<ContestantImportPreview | undefined>();
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const confirmingRef = useRef(false);
  const [uploadError, setUploadError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [contestants, setContestants] = useState<ContestantRecord[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | "KING" | "QUEEN">("all");
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    let current = true;
    void listContestants({ page, pageSize, search, category })
      .then((result) => {
        if (!current) return;
        setContestants(result.contestants);
        setTotal(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
        setListError("");
      })
      .catch((error: unknown) => {
        if (current) setListError(getErrorMessage(error));
      })
      .finally(() => {
        if (current) setListLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page, reloadCount, search, category]);

  function resetPreview() {
    setPreview(undefined);
    setSelectedFile(undefined);
    setFileInputKey((value) => value + 1);
    setUploadError("");
  }

  function handleFileChange(file: File | undefined) {
    setSelectedFile(file);
    setPreview(undefined);
    setUploadError("");
    setSuccessMessage("");
  }

  async function handlePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUploadError("");
    setSuccessMessage("");
    if (!selectedFile) {
      setUploadError("Choose a CSV file first.");
      return;
    }
    if (!selectedFile.name.toLowerCase().endsWith(".csv")) {
      setUploadError("Choose a file with the .csv extension.");
      return;
    }
    if (selectedFile.size > maxFileBytes) {
      setUploadError("CSV files must be 2 MB or smaller.");
      return;
    }

    setPreviewing(true);
    setPreview(undefined);
    try {
      setPreview(await previewContestantCsv(selectedFile));
    } catch (error: unknown) {
      setUploadError(getErrorMessage(error));
    } finally {
      setPreviewing(false);
    }
  }

  async function handleConfirmImport() {
    if (confirmingRef.current) return;
    if (!preview?.batchId || preview.validRows === 0) return;
    confirmingRef.current = true;
    const confirmed = window.confirm(
      `Import ${preview.validRows} valid contestant records? ${preview.invalidRows} invalid rows will not be imported.`,
    );
    if (!confirmed) {
      confirmingRef.current = false;
      return;
    }

    setImporting(true);
    setUploadError("");
    try {
      const importedCount = await confirmContestantImport(preview.batchId);
      setSuccessMessage(`Import complete: ${importedCount} contestants added.`);
      resetPreview();
      setListLoading(true);
      setPage(1);
      setReloadCount((value) => value + 1);
    } catch (error: unknown) {
      setUploadError(getErrorMessage(error));
      setPreview(undefined);
    } finally {
      setImporting(false);
      confirmingRef.current = false;
    }
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
    setListLoading(true);
    setReloadCount((value) => value + 1);
  }

  return (
    <main className="admin-page">
      <header className="admin-topbar">
        <Link className="admin-brand" to="/">
          <span className="brand-mark" aria-hidden="true">C</span>
          Campus Crown
        </Link>
        <nav className="admin-nav" aria-label="Administration">
          <Link to="/admin/majors">Majors</Link>
          <Link aria-current="page" to="/admin/contestants">Contestants</Link>
          <Link to="/admin/sessions">Sessions</Link>
          <Link to="/admin/results">Results</Link>
          <Link to="/admin/tie-breaks">Tie-breaks</Link>
        </nav>
      </header>

      <section className="admin-content" aria-labelledby="contestant-heading">
        <Link className="admin-back" to="/">← Back to home</Link>
        <div className="admin-heading-row">
          <div>
            <p className="auth-kicker">ELECTION ROSTER</p>
            <h1 id="contestant-heading">Contestants</h1>
            <p className="admin-description">
              Preview and import contestant records from a CSV file.
            </p>
          </div>
        </div>

        <section className="admin-panel" aria-labelledby="csv-upload-heading">
          <h2 id="csv-upload-heading">Import contestants</h2>
          <p className="contestant-help">
            CSV columns: <code>bib_number,name,major,category</code>. Major accepts an active major name or code; category must be KING or QUEEN. Maximum file size: 2 MB.
          </p>
          <form className="contestant-upload-form" onSubmit={handlePreview}>
            <label className="contestant-file-label" htmlFor="contestant-csv">
              CSV file
              <input
                key={fileInputKey}
                accept=".csv,text/csv,application/vnd.ms-excel"
                id="contestant-csv"
                onChange={(event) => handleFileChange(event.currentTarget.files?.[0])}
                type="file"
              />
            </label>
            {selectedFile && <span className="contestant-file-name">{selectedFile.name}</span>}
            <button className="auth-submit contestant-preview-button" disabled={previewing || !selectedFile} type="submit">
              {previewing ? "Validating CSV…" : "Upload and preview"}
            </button>
          </form>
          {uploadError && <p className="auth-message error-text" role="alert">{uploadError}</p>}
          {successMessage && <p className="auth-message success-text" role="status">{successMessage}</p>}

          {preview && (
            <div className="contestant-preview" aria-labelledby="preview-heading">
              <div className="contestant-preview-heading">
                <div>
                  <h3 id="preview-heading">Import preview</h3>
                  <p>Review each row before confirming the import.</p>
                </div>
                <button className="admin-secondary-button" onClick={resetPreview} type="button">Discard preview</button>
              </div>
              <div className="contestant-summary">
                <div><strong>{preview.totalRows}</strong><span>Total rows</span></div>
                <div><strong>{preview.validRows}</strong><span>Valid</span></div>
                <div><strong>{preview.invalidRows}</strong><span>Invalid</span></div>
                <div><strong>{preview.duplicateRows}</strong><span>Duplicate rows</span></div>
              </div>
              {preview.validRows > 0 && preview.invalidRows > 0 && (
                <p className="contestant-partial-note">
                  Only the {preview.validRows} valid records are eligible for import. Invalid rows will be excluded.
                </p>
              )}
              {preview.batchId && preview.validRows > 0 && (
                <div className="contestant-confirm-row">
                  <button className="auth-submit" disabled={importing} onClick={() => void handleConfirmImport()} type="button">
                    {importing ? "Importing…" : `Confirm import of ${preview.validRows} valid records`}
                  </button>
                </div>
              )}
              <div className="major-table-wrap">
                <table className="major-table contestant-preview-table">
                  <thead>
                    <tr><th scope="col">CSV row</th><th scope="col">Bib Number</th><th scope="col">Name</th><th scope="col">Major</th><th scope="col">Category</th><th scope="col">Validation</th></tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((row) => (
                      <tr key={row.rowNumber}>
                        <td>{row.rowNumber}</td>
                        <td>{row.bibNumber || "—"}</td>
                        <td>{row.name || "—"}</td>
                        <td>{row.major || "—"}</td>
                        <td>{row.category || "—"}</td>
                        <td>
                          <span className={`contestant-row-status ${row.valid ? "is-valid" : "is-invalid"}`}>
                            {row.valid ? "Valid" : row.duplicate ? "Duplicate" : "Invalid"}
                          </span>
                          {row.errors.length > 0 && (
                            <ul className="contestant-row-errors">
                              {row.errors.map((message, index) => <li key={`${row.rowNumber}-${index}`}>{message}</li>)}
                            </ul>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        <section className="admin-panel" aria-labelledby="contestant-list-heading">
          <div className="admin-list-heading">
            <div>
              <h2 id="contestant-list-heading">Contestant list</h2>
              <p>{total} {total === 1 ? "contestant" : "contestants"}</p>
            </div>
            <form className="major-search" onSubmit={handleSearch} role="search">
              <label className="visually-hidden" htmlFor="contestant-search">Search contestants</label>
              <input
                id="contestant-search"
                maxLength={100}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search Bib Number, name, or major"
                value={searchInput}
              />
              <button className="admin-secondary-button" type="submit">Search</button>
            </form>
            <label className="contestant-category-filter">
              Category
              <select
                onChange={(event) => {
                  setCategory(event.currentTarget.value as "all" | "KING" | "QUEEN");
                  setPage(1);
                  setListLoading(true);
                }}
                value={category}
              >
                <option value="all">All</option>
                <option value="KING">KING</option>
                <option value="QUEEN">QUEEN</option>
              </select>
            </label>
          </div>
          {listError && <p className="auth-message error-text" role="alert">{listError}</p>}
          {listLoading ? (
            <p className="admin-state" role="status">Loading contestants…</p>
          ) : contestants.length === 0 ? (
            <p className="admin-state">No contestants found.</p>
          ) : (
            <div className="major-table-wrap">
              <table className="major-table">
                <thead>
                  <tr><th scope="col">Bib Number</th><th scope="col">Name</th><th scope="col">Major</th><th scope="col">Category</th></tr>
                </thead>
                <tbody>
                  {contestants.map((contestant) => (
                    <tr key={contestant.id}>
                      <td><span className="major-code">{contestant.bibNumber}</span></td>
                      <td>{contestant.name}</td>
                      <td>{contestant.majorName}</td>
                      <td>{contestant.category}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <footer className="major-pagination">
            <span>Page {totalPages === 0 ? 0 : page} of {totalPages}</span>
            <div>
              <button className="admin-secondary-button" disabled={page <= 1 || listLoading} onClick={() => { setListLoading(true); setPage((value) => value - 1); }} type="button">Previous</button>
              <button className="admin-secondary-button" disabled={page >= totalPages || listLoading} onClick={() => { setListLoading(true); setPage((value) => value + 1); }} type="button">Next</button>
            </div>
          </footer>
        </section>
      </section>
    </main>
  );
}
