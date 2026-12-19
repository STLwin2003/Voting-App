import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  createMajor,
  listManagedMajors,
  setMajorActive,
  updateMajor,
} from "../services/majors";
import type {
  ManagedMajor,
  MajorStatusFilter,
} from "../types/major-management";

const pageSize = 10;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The request could not be completed";
}

export function MajorManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
    return <Navigate replace to="/" />;
  }

  return <MajorManagementContent />;
}

function MajorManagementContent() {
  const [majors, setMajors] = useState<ManagedMajor[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [reloadCount, setReloadCount] = useState(0);
  const [status, setStatus] = useState<MajorStatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [formMessage, setFormMessage] = useState("");
  const [editingMajor, setEditingMajor] = useState<ManagedMajor | undefined>();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");

  useEffect(() => {
    let current = true;
    void listManagedMajors({ page, pageSize, search, status })
      .then((result) => {
        if (!current) return;
        setMajors(result.majors);
        setTotal(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
        setError("");
      })
      .catch((loadError: unknown) => {
        if (current) setError(errorMessage(loadError));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page, reloadCount, search, status]);

  function beginCreate() {
    setEditingMajor(undefined);
    setName("");
    setCode("");
    setFormMessage("");
  }

  function beginEdit(major: ManagedMajor) {
    setEditingMajor(major);
    setName(major.name);
    setCode(major.code);
    setFormMessage("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormMessage("");
    setError("");
    try {
      if (editingMajor) {
        await updateMajor(editingMajor.id, { name, code });
        setFormMessage("Major updated.");
      } else {
        await createMajor({ name, code });
        setFormMessage("Major created.");
      }
      setEditingMajor(undefined);
      setName("");
      setCode("");
      setLoading(true);
      setPage(1);
      setReloadCount((value) => value + 1);
    } catch (saveError: unknown) {
      setFormMessage(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(major: ManagedMajor) {
    const nextActive = !major.isActive;
    if (
      !nextActive &&
      !window.confirm(
        `Deactivate ${major.name}? Students will no longer be able to select it during registration. Existing records will be preserved.`,
      )
    ) {
      return;
    }
    setError("");
    try {
      await setMajorActive(major.id, nextActive);
      setLoading(true);
      setReloadCount((value) => value + 1);
    } catch (statusError: unknown) {
      setError(errorMessage(statusError));
    }
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
    setLoading(true);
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
          <Link aria-current="page" to="/admin/majors">Majors</Link>
          <Link to="/admin/contestants">Contestants</Link>
          <Link to="/admin/sessions">Sessions</Link>
          <Link to="/admin/results">Results</Link>
          <Link to="/admin/tie-breaks">Tie-breaks</Link>
        </nav>
      </header>

      <section className="admin-content" aria-labelledby="major-heading">
        <Link className="admin-back" to="/">← Back to home</Link>
        <div className="admin-heading-row">
          <div>
            <p className="auth-kicker">ACADEMIC STRUCTURE</p>
            <h1 id="major-heading">Manage majors</h1>
            <p className="admin-description">
              Create and update majors while preserving existing university records.
            </p>
          </div>
          <button className="auth-submit admin-add-button" onClick={beginCreate} type="button">
            Add major
          </button>
        </div>

        <section className="admin-panel" aria-labelledby="major-form-heading">
          <h2 id="major-form-heading">{editingMajor ? "Edit major" : "Create a major"}</h2>
          <form className="major-form" onSubmit={handleSubmit}>
            <label>
              Major name
              <input
                maxLength={255}
                onChange={(event) => setName(event.target.value)}
                placeholder="Computer Science"
                required
                value={name}
              />
            </label>
            <label>
              Code
              <input
                maxLength={50}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="CS"
                required
                value={code}
              />
            </label>
            <div className="major-form-actions">
              {editingMajor && (
                <button className="admin-secondary-button" onClick={beginCreate} type="button">
                  Cancel edit
                </button>
              )}
              <button className="auth-submit" disabled={saving} type="submit">
                {saving ? "Saving…" : editingMajor ? "Save changes" : "Create major"}
              </button>
            </div>
          </form>
          {formMessage && (
            <p className={`auth-message ${formMessage.endsWith(".") ? "success-text" : "error-text"}`} role="status">
              {formMessage}
            </p>
          )}
        </section>

        <section className="admin-panel" aria-labelledby="major-list-heading">
          <div className="admin-list-heading">
            <div>
              <h2 id="major-list-heading">All majors</h2>
              <p>{total} {total === 1 ? "major" : "majors"}</p>
            </div>
            <div className="admin-list-controls">
              <form className="major-search" onSubmit={handleSearch} role="search">
                <label className="visually-hidden" htmlFor="major-search">Search majors</label>
                <input
                  id="major-search"
                  maxLength={100}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search name or code"
                  value={searchInput}
                />
                <button className="admin-secondary-button" type="submit">Search</button>
              </form>
              <label className="major-status-filter">
                <span className="visually-hidden">Filter majors by status</span>
                <select
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (value === "all" || value === "active" || value === "inactive") {
                      setStatus(value);
                    }
                    setPage(1);
                    setLoading(true);
                    setReloadCount((count) => count + 1);
                  }}
                  value={status}
                >
                  <option value="all">All statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
            </div>
          </div>

          {error && <p className="auth-message error-text" role="alert">{error}</p>}
          {loading ? (
            <p className="admin-state" role="status">Loading majors…</p>
          ) : majors.length === 0 ? (
            <p className="admin-state">No majors match these filters.</p>
          ) : (
            <div className="major-table-wrap">
              <table className="major-table">
                <thead>
                  <tr><th scope="col">Major</th><th scope="col">Code</th><th scope="col">Status</th><th scope="col">Actions</th></tr>
                </thead>
                <tbody>
                  {majors.map((major) => (
                    <tr key={major.id}>
                      <td>{major.name}</td>
                      <td><span className="major-code">{major.code}</span></td>
                      <td><span className={`major-status ${major.isActive ? "is-active" : "is-inactive"}`}>{major.isActive ? "Active" : "Inactive"}</span></td>
                      <td>
                        <div className="major-row-actions">
                          <button className="admin-link-button" onClick={() => beginEdit(major)} type="button">Edit</button>
                          <button className="admin-link-button" onClick={() => void handleStatusChange(major)} type="button">
                            {major.isActive ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <footer className="major-pagination">
            <span>Page {totalPages === 0 ? 0 : page} of {totalPages}</span>
            <div>
              <button className="admin-secondary-button" disabled={page <= 1 || loading} onClick={() => { setLoading(true); setPage((value) => value - 1); }} type="button">Previous</button>
              <button className="admin-secondary-button" disabled={page >= totalPages || loading} onClick={() => { setLoading(true); setPage((value) => value + 1); }} type="button">Next</button>
            </div>
          </footer>
        </section>
      </section>
    </main>
  );
}
