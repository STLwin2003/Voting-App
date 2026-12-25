import { useEffect, useRef, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { AdminLayout } from "../components/admin/AdminLayout";
import {
  ConfirmDialog,
  FormDrawer,
  EmptyState,
  ErrorState,
  LoadingState,
} from "../components/admin/AdminControls";
import {
  IconAdd,
  IconCheck,
  IconDelete,
  IconEdit,
} from "../components/icons/StitchIcons";
import { canAdminWrite, getAccessToken, getAuthenticatedUser } from "../services/auth";
import {
  createMajor,
  listManagedMajors,
  setMajorActive,
  updateMajor,
} from "../services/majors";
import {
  getMajorBadgeColors,
  getMajorBadgeStyle,
  MAJOR_BADGE_COLORS,
  normalizeMajorBadgeColor,
  type MajorBadgeColor,
} from "../lib/major-badge";
import { CustomSelect } from "../components/ui/CustomSelect";
import type { ManagedMajor } from "../types/major-management";

function normalizeBibInput(raw: string): string {
  return raw.replace(/^#/, "").trim();
}

export function MajorManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") return <Navigate replace to="/" />;
  return <MajorManagementContent canWrite={canAdminWrite(user)} />;
}

function MajorManagementContent({ canWrite }: { canWrite: boolean }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [majors, setMajors] = useState<ManagedMajor[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState("");
  const [error, setError] = useState("");
  const [kingError, setKingError] = useState("");
  const [queenError, setQueenError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadCount, setReloadCount] = useState(0);

  const [editingMajor, setEditingMajor] = useState<ManagedMajor | undefined>();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [badgeStyle, setBadgeStyle] = useState<MajorBadgeColor>("green");
  const [kingName, setKingName] = useState("");
  const [kingBib, setKingBib] = useState("");
  const [queenName, setQueenName] = useState("");
  const [queenBib, setQueenBib] = useState("");
  const [confirmMajor, setConfirmMajor] = useState<ManagedMajor | null>(null);

  const savingRef = useRef(false);
  const statusBusyRef = useRef(false);

  useEffect(() => {
    let current = true;
    void listManagedMajors({ page: 1, pageSize: 100, search: "", status: "all" })
      .then((result) => {
        if (!current) return;
        setMajors(result.majors);
        setError("");
      })
      .catch((cause: unknown) => {
        if (current) setError(cause instanceof Error ? cause.message : "Could not load majors");
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [reloadCount]);

  function resetFormState() {
    setEditingMajor(undefined);
    setName("");
    setCode("");
    setBadgeStyle("green");
    setKingName("");
    setKingBib("");
    setQueenName("");
    setQueenBib("");
    setError("");
    setKingError("");
    setQueenError("");
  }

  function closeDrawer() {
    if (savingRef.current) return;
    setDrawerOpen(false);
    resetFormState();
  }

  function beginCreate() {
    if (!canWrite) return;
    resetFormState();
    setNotice("");
    setDrawerOpen(true);
  }

  function beginEdit(major: ManagedMajor) {
    if (!canWrite) return;
    setEditingMajor(major);
    setName(major.name);
    setCode(major.code);
    setBadgeStyle(normalizeMajorBadgeColor(major.badgeStyle));
    setKingName(major.kingCandidate?.name ?? "");
    setKingBib(major.kingCandidate ? `#${major.kingCandidate.bibNumber.replace(/^#/, "")}` : "");
    setQueenName(major.queenCandidate?.name ?? "");
    setQueenBib(major.queenCandidate ? `#${major.queenCandidate.bibNumber.replace(/^#/, "")}` : "");
    setError("");
    setKingError("");
    setQueenError("");
    setNotice("");
    setDrawerOpen(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || savingRef.current) return;

    const trimmedName = name.trim();
    const normalizedCode = code.trim().toUpperCase();
    const trimmedKingName = kingName.trim();
    const normalizedKingBib = normalizeBibInput(kingBib);
    const trimmedQueenName = queenName.trim();
    const normalizedQueenBib = normalizeBibInput(queenBib);

    let nextKingError = "";
    let nextQueenError = "";

    const hasAnyKing = Boolean(trimmedKingName || kingBib.trim());
    const hasAnyQueen = Boolean(trimmedQueenName || queenBib.trim());

    if (hasAnyKing && (!trimmedKingName || !normalizedKingBib)) {
      nextKingError = "Enter both King name and badge number, or leave both empty to clear.";
    }
    if (hasAnyQueen && (!trimmedQueenName || !normalizedQueenBib)) {
      nextQueenError = "Enter both Queen name and badge number, or leave both empty to clear.";
    }

    setKingError(nextKingError);
    setQueenError(nextQueenError);
    if (nextKingError || nextQueenError) return;

    savingRef.current = true;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const payload = {
        name: trimmedName,
        code: normalizedCode,
        badgeStyle,
        kingCandidate:
          trimmedKingName && normalizedKingBib
            ? { name: trimmedKingName, bibNumber: normalizedKingBib }
            : null,
        queenCandidate:
          trimmedQueenName && normalizedQueenBib
            ? { name: trimmedQueenName, bibNumber: normalizedQueenBib }
            : null,
      };
      if (editingMajor) {
        await updateMajor(editingMajor.id, payload);
        resetFormState();
        setDrawerOpen(false);
        setNotice(`Updated ${payload.code}.`);
      } else {
        await createMajor(payload);
        resetFormState();
        setDrawerOpen(false);
        setNotice(`Created ${payload.code}.`);
      }
      setReloadCount((v) => v + 1);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save major");
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  async function handleStatusChange(major: ManagedMajor) {
    if (!canWrite || statusBusyRef.current) return;
    const nextActive = !major.isActive;
    statusBusyRef.current = true;
    setStatusBusyId(major.id);
    setConfirmMajor(null);
    setError("");
    setNotice("");
    try {
      await setMajorActive(major.id, nextActive);
      setNotice(`${major.code} marked ${nextActive ? "active" : "inactive"}.`);
      setReloadCount((v) => v + 1);
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : "Status update failed");
    } finally {
      setStatusBusyId("");
      statusBusyRef.current = false;
    }
  }

  return (
    <AdminLayout title="Major Categories">
      <div className="cc-page-heading">
        <div>
          <h1>Major Categories</h1>
          <p>
            {canWrite
              ? "Manage engineering departments, short codes, active ballot eligibility, and optional default King/Queen references."
              : "Read-only access — view engineering departments, short codes, and active ballot eligibility."}
          </p>
        </div>
        {canWrite && (
          <button className="cc-primary" type="button" onClick={beginCreate}>
            <IconAdd width={18} height={18} />
            <span>Add Major</span>
          </button>
        )}
      </div>

      {error && !drawerOpen && <ErrorState>{error}</ErrorState>}
      {notice && <p className="cc-feedback" role="status">{notice}</p>}

      {loading ? (
        <LoadingState>Loading majors…</LoadingState>
      ) : (
        <div className="st-full-width">
          {majors.length === 0 ? (
            <section className="cc-content-card">
              <EmptyState>
                {canWrite
                  ? "No majors yet. Add your first department using the Add Major button."
                  : "No majors have been configured yet."}
              </EmptyState>
            </section>
          ) : (
            <div className="cc-major-grid">
              {majors.map((major) => (
                  <article
                    key={major.id}
                    className={`cc-major-card${editingMajor?.id === major.id ? " is-selected" : ""}`}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                      <div className="cc-card-top">
                        <span className="cc-code" style={getMajorBadgeStyle(major.badgeStyle)}>
                          {major.code}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          className="st-switch"
                          aria-checked={major.isActive}
                          aria-label={`Toggle ${major.code} active status`}
                          disabled={!canWrite || statusBusyId !== ""}
                          onClick={() => {
                            if (!canWrite) return;
                            if (major.isActive) setConfirmMajor(major);
                            else void handleStatusChange(major);
                          }}
                        >
                          <span className="st-switch-thumb">
                            {major.isActive && <IconCheck width={11} height={11} />}
                          </span>
                        </button>
                      </div>
                      <div>
                        <h3>{major.name}</h3>
                        <p className="cc-major-meta">
                          {(major.registeredVoters ?? 0).toLocaleString()} registered voters
                        </p>
                      </div>
                    </div>

                    {canWrite && (
                      <div className="cc-row-actions">
                        <button type="button" className="st-icon-btn" aria-label={`Edit ${major.code}`} onClick={() => beginEdit(major)}>
                          <IconEdit width={18} height={18} />
                        </button>
                        <button
                          type="button"
                          className="st-icon-btn is-danger"
                          aria-label={`Deactivate ${major.code}`}
                          disabled={!major.isActive || statusBusyId !== ""}
                          onClick={() => setConfirmMajor(major)}
                        >
                          <IconDelete width={18} height={18} />
                        </button>
                      </div>
                    )}
                  </article>
              ))}
            </div>
          )}

          {/* Persistent Right-Side Panel: Add / Edit Major Category */}
          {canWrite && drawerOpen && (
            <FormDrawer title={editingMajor ? "Edit Major" : "Add Major"} onClose={closeDrawer}>
              <div className="st-side-panel st-drawer-form">
                {error && <ErrorState>{error}</ErrorState>}
                <form onSubmit={(e) => void handleSubmit(e)}>
                  <label>
                    Major Name
                    <input
                      required
                      maxLength={255}
                      placeholder="Computer Engineering & IT"
                      value={name}
                      onChange={(e) => setName(e.currentTarget.value)}
                    />
                  </label>

                  <label>
                    Short Code
                    <input
                      required
                      maxLength={50}
                      placeholder="CEIT"
                      value={code}
                      onChange={(e) => setCode(e.currentTarget.value.toUpperCase())}
                    />
                  </label>

                  <label>
                    <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <span>Badge Tag Color</span>
                      <span
                        className="cc-code"
                        style={{
                          padding: "2px 10px",
                          fontSize: 11,
                          ...getMajorBadgeStyle(badgeStyle),
                        }}
                      >
                        {code.trim().toUpperCase() || "PREVIEW"}
                      </span>
                    </span>
                    <CustomSelect
                      aria-label="Badge Tag Color"
                      value={badgeStyle}
                      onChange={(next) => setBadgeStyle(next as MajorBadgeColor)}
                      options={MAJOR_BADGE_COLORS.map((opt) => {
                        const meta = getMajorBadgeColors(opt.value);
                        return {
                          value: opt.value,
                          label: opt.label,
                          swatch: {
                            backgroundColor: meta.background,
                            border: meta.border,
                          },
                        };
                      })}
                    />
                  </label>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      King Candidate <small style={{ fontWeight: 400, color: "#5f6e84" }}>(optional reference)</small>
                    </span>
                    <div className="st-grid-pair">
                      <label>
                        <span className="st-sub-label">Name</span>
                        <input
                          maxLength={255}
                          placeholder="Candidate name"
                          value={kingName}
                          onChange={(e) => {
                            setKingName(e.currentTarget.value);
                            if (kingError) setKingError("");
                          }}
                        />
                      </label>
                      <label>
                        <span className="st-sub-label">Badge No.</span>
                        <input
                          className="cc-tabular"
                          maxLength={20}
                          placeholder="#12"
                          value={kingBib}
                          onChange={(e) => {
                            setKingBib(e.currentTarget.value);
                            if (kingError) setKingError("");
                          }}
                        />
                      </label>
                    </div>
                    {kingError && (
                      <small style={{ color: "#ba1a1a", fontSize: 12 }} role="alert">
                        {kingError}
                      </small>
                    )}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      Queen Candidate <small style={{ fontWeight: 400, color: "#5f6e84" }}>(optional reference)</small>
                    </span>
                    <div className="st-grid-pair">
                      <label>
                        <span className="st-sub-label">Name</span>
                        <input
                          maxLength={255}
                          placeholder="Candidate name"
                          value={queenName}
                          onChange={(e) => {
                            setQueenName(e.currentTarget.value);
                            if (queenError) setQueenError("");
                          }}
                        />
                      </label>
                      <label>
                        <span className="st-sub-label">Badge No.</span>
                        <input
                          className="cc-tabular"
                          maxLength={20}
                          placeholder="#19"
                          value={queenBib}
                          onChange={(e) => {
                            setQueenBib(e.currentTarget.value);
                            if (queenError) setQueenError("");
                          }}
                        />
                      </label>
                    </div>
                    {queenError && (
                      <small style={{ color: "#ba1a1a", fontSize: 12 }} role="alert">
                        {queenError}
                      </small>
                    )}
                  </div>

                  <small style={{ color: "#5f6e84", fontSize: 12 }}>
                    Leave both fields empty for a candidate to omit or clear the default reference.
                  </small>

                  <div className="st-grid-2">
                    <button className="cc-secondary" type="button" disabled={saving} onClick={closeDrawer}>
                      Cancel
                    </button>
                    <button className="cc-primary" type="submit" disabled={saving}>
                      {saving ? "Saving…" : "Save Major"}
                    </button>
                  </div>
                </form>
              </div>
            </FormDrawer>
          )}
        </div>
      )}

      {canWrite && confirmMajor && (
        <ConfirmDialog
          title="Deactivate major"
          onCancel={() => setConfirmMajor(null)}
          onConfirm={() => void handleStatusChange(confirmMajor)}
        >
          Deactivate <strong>{confirmMajor.name}</strong>? Students will no longer be able to select it during registration.
        </ConfirmDialog>
      )}
    </AdminLayout>
  );
}
