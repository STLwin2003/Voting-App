import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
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
import { CustomSelect } from "../components/ui/CustomSelect";
import {
  IconAdminPanelSettings,
  IconCheck,
  IconDelete,
  IconEdit,
  IconEditNote,
  IconEye,
  IconEyeOff,
  IconHowToReg,
  IconLockReset,
  IconPersonAdd,
  IconSearch,
  IconShieldLock,
} from "../components/icons/StitchIcons";
import {
  getAccessToken,
  getAuthenticatedUser,
  updateAuthenticatedUser,
} from "../services/auth";
import {
  createAdminUser,
  deleteAdminUser,
  listAdminUsers,
  resetAdminUserPassword,
  updateAdminUser,
  type AdminUserRow,
} from "../services/users";
import type { AdminPermission, UserStatus } from "../types/auth";
import "./admin-dashboard-page.css";
import "./admin-pages-redesign.css";

type DrawerMode = "create" | "edit" | "reset";
type AccessFilter = "ALL" | "SUPER_ADMIN" | "READ";
type StatusFilter = "ALL" | UserStatus;

export function AdminManagementPage() {
  const user = getAuthenticatedUser();
  if (!getAccessToken() || !user) return <Navigate replace to="/admin/login" />;
  if (user.role !== "SUPER_ADMIN") return <Navigate replace to="/admin/dashboard" />;
  return <AdminManagementContent currentUserId={user.id} />;
}

function roleLabel(row: AdminUserRow): string {
  if (row.role === "SUPER_ADMIN" || row.adminPermission === "READ_WRITE") {
    return "Super Admin";
  }
  return "Admin";
}

function permissionLabel(row: AdminUserRow): { text: string; isWrite: boolean } {
  if (row.role === "SUPER_ADMIN" || row.adminPermission === "READ_WRITE") {
    return { text: "Super Admin", isWrite: true };
  }
  return { text: "Admin", isWrite: false };
}

function AdminManagementContent({ currentUserId }: { currentUserId: string }) {
  const [admins, setAdmins] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  const [search, setSearch] = useState("");
  const [accessFilter, setAccessFilter] = useState<AccessFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [page, setPage] = useState(1);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<DrawerMode>("create");
  const [selected, setSelected] = useState<AdminUserRow | null>(null);

  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [permission, setPermission] = useState<AdminPermission>("READ");
  const [accountStatus, setAccountStatus] = useState<UserStatus>("ACTIVE");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [actionBusyId, setActionBusyId] = useState("");
  const [confirmStatus, setConfirmStatus] = useState<AdminUserRow | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminUserRow | null>(null);

  const savingRef = useRef(false);
  const actionBusyRef = useRef(false);

  useEffect(() => {
    let active = true;
    void listAdminUsers({ roles: ["ADMIN", "SUPER_ADMIN"] })
      .then((rows) => {
        if (!active) return;
        setAdmins(rows);
        setLoadError("");
      })
      .catch((cause: unknown) => {
        if (active) {
          setLoadError(
            cause instanceof Error ? cause.message : "Could not load administrator accounts",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reload]);

  const filteredAdmins = useMemo(() => {
    const query = search.trim().toLowerCase();
    return admins.filter((row) => {
      if (
        accessFilter === "SUPER_ADMIN" &&
        !(row.role === "SUPER_ADMIN" || row.adminPermission === "READ_WRITE")
      ) {
        return false;
      }
      if (
        accessFilter === "READ" &&
        !(row.role === "ADMIN" && row.adminPermission !== "READ_WRITE")
      ) {
        return false;
      }
      if (statusFilter !== "ALL" && row.status !== statusFilter) return false;
      if (query) {
        const haystacks = [row.name, row.email ?? "", roleLabel(row)];
        if (!haystacks.some((val) => val.toLowerCase().includes(query))) return false;
      }
      return true;
    });
  }, [admins, search, accessFilter, statusFilter]);

  const adminPage = paginateRows(filteredAdmins, page, TABLE_PAGE_SIZE);

  const activeCount = admins.filter((a) => a.status === "ACTIVE").length;
  const writeCount = admins.filter(
    (a) => a.role === "SUPER_ADMIN" || a.adminPermission === "READ_WRITE",
  ).length;
  const readOnlyCount = admins.filter(
    (a) => a.role === "ADMIN" && a.adminPermission !== "READ_WRITE",
  ).length;

  function resetFormFields() {
    setSelected(null);
    setAdminName("");
    setAdminEmail("");
    setAdminPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setPermission("READ");
    setAccountStatus("ACTIVE");
    setFormError("");
  }

  function closeDrawer() {
    if (savingRef.current) return;
    setDrawerOpen(false);
    resetFormFields();
  }

  function beginCreate() {
    resetFormFields();
    setDrawerMode("create");
    setActionError("");
    setNotice("");
    setDrawerOpen(true);
  }

  function beginEdit(row: AdminUserRow) {
    setDrawerMode("edit");
    setSelected(row);
    setAdminName(row.name);
    setAdminEmail(row.email ?? "");
    setAdminPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setPermission(row.adminPermission === "READ_WRITE" ? "READ_WRITE" : "READ");
    setAccountStatus(row.status);
    setFormError("");
    setActionError("");
    setNotice("");
    setDrawerOpen(true);
  }

  function beginReset(row: AdminUserRow) {
    setDrawerMode("reset");
    setSelected(row);
    setAdminName(row.name);
    setAdminEmail(row.email ?? "");
    setAdminPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setFormError("");
    setActionError("");
    setNotice("");
    setDrawerOpen(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;

    const trimmedName = adminName.trim();
    const trimmedEmail = adminEmail.trim();

    if (drawerMode !== "reset" && !trimmedName) {
      setFormError("Admin name is required.");
      return;
    }
    if (drawerMode !== "edit") {
      if (adminPassword.length < 6) {
        setFormError("Admin password must be at least 6 characters.");
        return;
      }
      if (adminPassword !== confirmPassword) {
        setFormError("Passwords do not match.");
        return;
      }
    }

    savingRef.current = true;
    setSaving(true);
    setFormError("");
    setActionError("");
    setNotice("");

    try {
      if (drawerMode === "reset" && selected) {
        await resetAdminUserPassword(selected.id, adminPassword);
        setDrawerOpen(false);
        resetFormFields();
        setNotice(`Password reset for ${selected.name}. Active refresh sessions were revoked.`);
      } else if (drawerMode === "edit" && selected) {
        const isTargetSuperAdmin = selected.role === "SUPER_ADMIN";
        const isSuperAdminSelection = permission === "READ_WRITE";
        const payload: Record<string, unknown> = {
          name: trimmedName,
          email: trimmedEmail || null,
          ...(isTargetSuperAdmin
            ? {}
            : {
                role: isSuperAdminSelection ? "SUPER_ADMIN" : "ADMIN",
                adminPermission: isSuperAdminSelection ? null : "READ",
                status: accountStatus,
              }),
        };
        const updated = await updateAdminUser(selected.id, payload);
        if (updated.id === currentUserId) {
          updateAuthenticatedUser(updated);
        }
        setDrawerOpen(false);
        resetFormFields();
        setNotice(`Updated admin account for ${updated.name}.`);
      } else {
        const isSuperAdminSelection = permission === "READ_WRITE";
        const created = await createAdminUser(
          isSuperAdminSelection
            ? {
                role: "SUPER_ADMIN",
                name: trimmedName,
                password: adminPassword,
                ...(trimmedEmail ? { email: trimmedEmail } : {}),
              }
            : {
                role: "ADMIN",
                name: trimmedName,
                password: adminPassword,
                adminPermission: "READ",
                ...(trimmedEmail ? { email: trimmedEmail } : {}),
              },
        );
        const label = isSuperAdminSelection ? "Super Admin" : "Admin";
        setDrawerOpen(false);
        resetFormFields();
        setNotice(`Created admin account for ${created.name} (${label}).`);
      }
      setReload((n) => n + 1);
    } catch (cause) {
      setFormError(
        cause instanceof Error ? cause.message : "Could not save admin account",
      );
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  async function handleToggleStatus() {
    if (!confirmStatus || actionBusyRef.current) return;
    const target = confirmStatus;
    const nextStatus: UserStatus = target.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    setConfirmStatus(null);
    actionBusyRef.current = true;
    setActionBusyId(target.id);
    setActionError("");
    setNotice("");
    try {
      await updateAdminUser(target.id, { status: nextStatus });
      setNotice(
        `${target.name} is now ${nextStatus === "ACTIVE" ? "Active" : "Suspended"}.`,
      );
      setReload((n) => n + 1);
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : "Could not update admin account status",
      );
    } finally {
      setActionBusyId("");
      actionBusyRef.current = false;
    }
  }

  async function handleDelete() {
    if (!confirmDelete || actionBusyRef.current) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    actionBusyRef.current = true;
    setActionBusyId(target.id);
    setActionError("");
    setNotice("");
    try {
      await deleteAdminUser(target.id);
      if (selected?.id === target.id) {
        setDrawerOpen(false);
        resetFormFields();
      }
      setNotice(`Removed admin account for ${target.name}.`);
      setReload((n) => n + 1);
    } catch (cause) {
      setActionError(
        cause instanceof Error ? cause.message : "Could not delete admin account",
      );
    } finally {
      setActionBusyId("");
      actionBusyRef.current = false;
    }
  }

  const panelTitle =
    drawerMode === "reset"
      ? "Reset Admin Password"
      : drawerMode === "edit"
        ? "Edit Admin Account"
        : "Create Admin Account";

  const isEditingSuperAdmin = drawerMode === "edit" && selected?.role === "SUPER_ADMIN";

  return (
    <AdminLayout title="Admin Accounts">
      <div className="cc-page-heading">
        <div>
          <h1>Admin Accounts</h1>
          <p>
            Create, update, reset credentials, and manage permissions for administrator
            accounts.
          </p>
        </div>
        <div className="ca-heading-actions">
          <span className="ca-super-pill">Super Admin Session</span>
          <button
            className="cc-primary"
            type="button"
            disabled={actionBusyId !== ""}
            onClick={beginCreate}
          >
            <IconPersonAdd width={18} height={18} />
            <span>Add Admin</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <section aria-label="Administrator summary" className="cc-dashboard-stats">
        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Total Admins</h2>
            <span className="st-kpi-icon is-slate" aria-hidden="true">
              <IconAdminPanelSettings width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{admins.length}</strong>
            <p>Provisioned admin accounts</p>
          </div>
        </article>

        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Active Admins</h2>
            <span className="st-kpi-icon is-green" aria-hidden="true">
              <IconHowToReg width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{activeCount}</strong>
            <p>Eligible to sign in</p>
          </div>
        </article>

        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Super Admin</h2>
            <span className="st-kpi-icon is-gold" aria-hidden="true">
              <IconShieldLock width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{writeCount}</strong>
            <p>Full management access</p>
          </div>
        </article>

        <article className="cc-content-card cc-dashboard-stat">
          <div className="st-kpi-head">
            <h2>Admin</h2>
            <span className="st-kpi-icon is-slate" aria-hidden="true">
              <IconEye width={18} height={18} />
            </span>
          </div>
          <div>
            <strong className="st-kpi-num">{readOnlyCount}</strong>
            <p>Observer access only</p>
          </div>
        </article>
      </section>

      {/* Filters */}
      <section className="cc-content-card ca-filters" aria-label="Administrator filters">
        <div className="cm-search-wrap">
          <span className="cm-search-icon" aria-hidden="true">
            <IconSearch width={18} height={18} />
          </span>
          <input
            id="admin-search"
            type="search"
            aria-label="Search administrators"
            placeholder="Search admin name or email..."
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
          />
        </div>
        <CustomSelect
          id="admin-access-filter"
          aria-label="Filter by role and access"
          value={accessFilter}
          onChange={(next) => {
            setAccessFilter(next as AccessFilter);
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Role: All" },
            { value: "SUPER_ADMIN", label: "Super Admin" },
            { value: "READ", label: "Admin" },
          ]}
        />
        <CustomSelect
          id="admin-status-filter"
          aria-label="Filter by account status"
          value={statusFilter}
          onChange={(next) => {
            setStatusFilter(next as StatusFilter);
            setPage(1);
          }}
          options={[
            { value: "ALL", label: "Status: All" },
            { value: "ACTIVE", label: "Active" },
            { value: "PENDING", label: "Pending" },
            { value: "SUSPENDED", label: "Suspended" },
          ]}
        />
      </section>

      {loadError && <ErrorState>{loadError}</ErrorState>}
      {actionError && !drawerOpen && <ErrorState>{actionError}</ErrorState>}
      {notice && (
        <p className="cc-feedback" role="status">
          {notice}
        </p>
      )}

      {loading ? (
        <LoadingState>Loading administrator accounts…</LoadingState>
      ) : (
        <div className="st-full-width">
          <section className="cc-content-card ca-table-card">
            {filteredAdmins.length === 0 ? (
              <EmptyState>
                {admins.length === 0
                  ? "No administrator accounts found."
                  : "No administrators match these filters."}
              </EmptyState>
            ) : (
              <>
              <DataTable label="Administrator accounts">
                <thead>
                  <tr>
                    <th scope="col">Administrator</th>
                    <th scope="col">Role &amp; Access</th>
                    <th scope="col">Status</th>
                    <th scope="col">Created</th>
                    <th scope="col" style={{ textAlign: "right" }}>
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {adminPage.items.map((row) => {
                    const badge = permissionLabel(row);
                    const isSelf = row.id === currentUserId;
                    const isSuperAdminRow = row.role === "SUPER_ADMIN";
                    const canManageRow = !isSuperAdminRow || isSelf;
                    const isRowBusy = actionBusyId !== "";

                    return (
                      <tr
                        key={row.id}
                        className={drawerOpen && selected?.id === row.id ? "is-selected" : undefined}
                      >
                        <td>
                          <strong>{row.name}</strong>
                          {isSelf && <span className="ca-self-tag">(You)</span>}
                          {row.email && <small className="ca-cell-sub">{row.email}</small>}
                        </td>
                        <td>
                          <span className={`ca-perm-pill ${badge.isWrite ? "is-rw" : "is-ro"}`}>
                            {badge.text}
                          </span>
                        </td>
                        <td>
                          <div className="ca-status-cell">
                            <StatusBadge status={row.status} />
                            {!isSuperAdminRow && (
                              <button
                                type="button"
                                role="switch"
                                className="st-switch"
                                aria-checked={row.status === "ACTIVE"}
                                aria-label={`Toggle active status for ${row.name}`}
                                disabled={isRowBusy}
                                onClick={() => setConfirmStatus(row)}
                              >
                                <span className="st-switch-thumb">
                                  {row.status === "ACTIVE" && <IconCheck width={11} height={11} />}
                                </span>
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="cc-tabular">
                          {row.createdAt ? new Date(row.createdAt).toLocaleDateString() : "—"}
                        </td>
                        <td>
                          <div className="ca-row-actions">
                            {canManageRow ? (
                              <>
                                <button
                                  type="button"
                                  className="st-icon-btn"
                                  disabled={isRowBusy}
                                  aria-label={`Edit ${row.name}`}
                                  onClick={() => beginEdit(row)}
                                >
                                  <IconEdit width={15} height={15} />
                                </button>
                                <button
                                  type="button"
                                  className="st-icon-btn"
                                  disabled={isRowBusy}
                                  aria-label={`Reset password for ${row.name}`}
                                  onClick={() => beginReset(row)}
                                >
                                  <IconLockReset width={15} height={15} />
                                </button>
                                {!isSuperAdminRow && (
                                  <button
                                    type="button"
                                    className="st-icon-btn is-danger"
                                    disabled={isRowBusy}
                                    aria-label={`Delete ${row.name}`}
                                    onClick={() => setConfirmDelete(row)}
                                  >
                                    <IconDelete width={15} height={15} />
                                  </button>
                                )}
                              </>
                            ) : (
                              <span className="ca-protected-tag">Protected</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
              <TablePagination
                page={adminPage.page}
                total={adminPage.total}
                onPageChange={setPage}
                label="Administrator accounts pagination"
              />
              </>
            )}
          </section>

          {drawerOpen && (
            <FormDrawer title={panelTitle} onClose={closeDrawer}>
              <div className="st-side-panel st-drawer-form">
                {formError && <ErrorState>{formError}</ErrorState>}

                <form onSubmit={(e) => void handleSubmit(e)}>
                  {drawerMode === "reset" && selected && (
                    <p className="ca-drawer-note">
                      Resetting password for <strong>{selected.name}</strong>. Active refresh
                      sessions will be revoked immediately.
                    </p>
                  )}

                  {drawerMode !== "reset" && (
                    <>
                      <label htmlFor="admin-form-name">
                        Admin Name
                        <input
                          id="admin-form-name"
                          type="text"
                          required
                          maxLength={255}
                          autoComplete="off"
                          placeholder="e.g. U Thura Aung"
                          value={adminName}
                          onChange={(e) => setAdminName(e.currentTarget.value)}
                        />
                      </label>

                      <label htmlFor="admin-form-email">
                        <span>
                          Email{" "}
                          <small style={{ fontWeight: 400, color: "#5f6e84" }}>(optional)</small>
                        </span>
                        <input
                          id="admin-form-email"
                          type="email"
                          maxLength={255}
                          autoComplete="off"
                          placeholder="admin@university.edu"
                          value={adminEmail}
                          onChange={(e) => setAdminEmail(e.currentTarget.value)}
                        />
                      </label>
                    </>
                  )}

                  {drawerMode !== "edit" && (
                    <>
                      <div className="ca-pw-field">
                        <label htmlFor="admin-form-password">
                          {drawerMode === "reset" ? "New Password" : "Admin Password"}
                        </label>
                        <div className="ca-pw-wrap">
                          <input
                            id="admin-form-password"
                            type={showPassword ? "text" : "password"}
                            required
                            minLength={6}
                            maxLength={128}
                            autoComplete="new-password"
                            placeholder="Min. 6 characters"
                            value={adminPassword}
                            onChange={(e) => setAdminPassword(e.currentTarget.value)}
                          />
                          <button
                            type="button"
                            className="ca-pw-toggle"
                            aria-label={showPassword ? "Hide password" : "Show password"}
                            aria-pressed={showPassword}
                            onClick={() => setShowPassword((prev) => !prev)}
                          >
                            {showPassword ? (
                              <IconEyeOff width={20} height={20} />
                            ) : (
                              <IconEye width={20} height={20} />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="ca-pw-field">
                        <label htmlFor="admin-form-confirm-password">Confirm Password</label>
                        <div className="ca-pw-wrap">
                          <input
                            id="admin-form-confirm-password"
                            type={showConfirmPassword ? "text" : "password"}
                            required
                            minLength={6}
                            maxLength={128}
                            autoComplete="new-password"
                            placeholder="Re-enter password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.currentTarget.value)}
                          />
                          <button
                            type="button"
                            className="ca-pw-toggle"
                            aria-label={
                              showConfirmPassword
                                ? "Hide confirm password"
                                : "Show confirm password"
                            }
                            aria-pressed={showConfirmPassword}
                            onClick={() => setShowConfirmPassword((prev) => !prev)}
                          >
                            {showConfirmPassword ? (
                              <IconEyeOff width={20} height={20} />
                            ) : (
                              <IconEye width={20} height={20} />
                            )}
                          </button>
                        </div>
                      </div>
                    </>
                  )}

                  {drawerMode !== "reset" && !isEditingSuperAdmin && (
                    <fieldset className="ca-fieldset">
                      <legend>Role &amp; Access</legend>
                      <div className="ca-perm-grid is-drawer">
                        <label className="ca-perm-option">
                          <input
                            type="radio"
                            name="admin-permission"
                            value="READ"
                            checked={permission === "READ"}
                            onChange={() => setPermission("READ")}
                          />
                          <div className="ca-perm-box">
                            <div className="ca-perm-top">
                              <span className="ca-perm-title">
                                <IconEye width={18} height={18} />
                                <span>Admin</span>
                              </span>
                              <span className="ca-radio-dot" aria-hidden="true" />
                            </div>
                            <p>View live results, dashboard stats, and export reports.</p>
                          </div>
                        </label>

                        <label className="ca-perm-option">
                          <input
                            type="radio"
                            name="admin-permission"
                            value="READ_WRITE"
                            checked={permission === "READ_WRITE"}
                            onChange={() => setPermission("READ_WRITE")}
                          />
                          <div className="ca-perm-box">
                            <div className="ca-perm-top">
                              <span className="ca-perm-title">
                                <IconEditNote width={18} height={18} />
                                <span>Super Admin</span>
                              </span>
                              <span className="ca-radio-dot" aria-hidden="true" />
                            </div>
                            <p>
                              Full Super Admin access including settings, admin accounts, and
                              election management. Cannot be deleted or downgraded by other
                              Super Admins.
                            </p>
                          </div>
                        </label>
                      </div>
                    </fieldset>
                  )}

                  {drawerMode === "edit" && !isEditingSuperAdmin && (
                    <label htmlFor="admin-form-status">
                      Account Status
                      <CustomSelect
                        id="admin-form-status"
                        value={accountStatus}
                        onChange={(next) => setAccountStatus(next as UserStatus)}
                        options={[
                          { value: "ACTIVE", label: "Active" },
                          { value: "SUSPENDED", label: "Suspended" },
                          ...(selected?.status === "PENDING"
                            ? [{ value: "PENDING", label: "Pending" }]
                            : []),
                        ]}
                      />
                    </label>
                  )}

                  {isEditingSuperAdmin && (
                    <p className="ca-drawer-note">
                      Super Admin role, full access permission, and active status cannot be
                      changed.
                    </p>
                  )}

                  <div className="st-grid-2">
                    <button
                      type="button"
                      className="cc-secondary"
                      disabled={saving}
                      onClick={closeDrawer}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="cc-primary" disabled={saving}>
                      {saving
                        ? "Saving…"
                        : drawerMode === "reset"
                          ? "Update Password"
                          : drawerMode === "edit"
                            ? "Save Changes"
                            : "Create Admin"}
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
            confirmStatus.status === "ACTIVE"
              ? "Suspend admin account"
              : "Activate admin account"
          }
          onCancel={() => setConfirmStatus(null)}
          onConfirm={() => void handleToggleStatus()}
        >
          {confirmStatus.status === "ACTIVE"
            ? `Suspend ${confirmStatus.name}? Their active refresh sessions will be revoked immediately.`
            : `Reactivate ${confirmStatus.name} so they can sign in to the Admin Console again?`}
        </ConfirmDialog>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete admin account"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => void handleDelete()}
        >
          Remove <strong>{confirmDelete.name}</strong>
          {confirmDelete.email ? ` (${confirmDelete.email})` : ""}? Their active sessions will
          be revoked and the account will be permanently deleted.
        </ConfirmDialog>
      )}
    </AdminLayout>
  );
}
