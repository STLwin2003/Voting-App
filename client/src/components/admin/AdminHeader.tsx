import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { getAuthenticatedUser, logoutSession } from "../../services/auth";
import { unifiedElectionApi, type ElectionControlStatus } from "../../services/unified-election";
import { IconChevronDown, IconLogout, IconSearch } from "../icons/StitchIcons";

function initials(name?: string): string {
  if (!name) return "AD";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function AdminHeader({
  menuOpen,
  onMenuToggle,
}: {
  title: string;
  menuOpen: boolean;
  onMenuToggle: () => void;
}) {
  const navigate = useNavigate();
  const user = getAuthenticatedUser();
  const [query, setQuery] = useState("");
  const [menuExpanded, setMenuExpanded] = useState(false);
  const [control, setControl] = useState<ElectionControlStatus | null>(null);

  useEffect(() => {
    let active = true;
    void unifiedElectionApi
      .control()
      .then((c) => {
        if (active) setControl(c);
      })
      .catch(() => {
        // Unified control table may be unmigrated (Decision 9 hold) — leave pill neutral
      });
    return () => {
      active = false;
    };
  }, []);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    const trimmed = query.trim();
    navigate(trimmed ? `/admin/students?q=${encodeURIComponent(trimmed)}` : "/admin/students");
  }

  function handleSignOut() {
    void logoutSession().finally(() => {
      navigate("/admin/login", { replace: true });
    });
  }

  const baseRoleLabel = user?.displayRole ?? user?.role ?? "ADMIN";
  const roleLabel =
    user?.role === "ADMIN"
      ? `${baseRoleLabel} (${user.adminPermission === "READ_WRITE" ? "Read and Write" : "Read Only"})`
      : baseRoleLabel;
  let pillClass = "cc-live-pill";
  let pillText = "System Live • Encrypted";
  if (control?.votingSystemLocked) {
    pillClass = "cc-live-pill is-locked";
    pillText = "System Locked";
  } else if (control?.activeMode) {
    const isPaused = control.activeSessionStatus === "PAUSED";
    pillClass = isPaused ? "cc-live-pill is-paused" : "cc-live-pill";
    const modeLabel = control.activeMode === "BY_MAJOR" ? "Major" : "Whole";
    pillText = isPaused ? `${modeLabel} Session Paused` : `Live • ${modeLabel} Mode`;
  }

  return (
    <header className="cc-header">
      <button
        className="cc-menu-toggle"
        type="button"
        aria-controls="cc-admin-sidebar"
        aria-expanded={menuOpen}
        onClick={onMenuToggle}
      >
        Menu
      </button>

      <form className="cc-header-search" role="search" onSubmit={submitSearch}>
        <span className="cc-header-search-icon" aria-hidden="true">
          <IconSearch width={18} height={18} />
        </span>
        <input
          type="search"
          aria-label="Global search"
          placeholder="Search candidates, voters, or events..."
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
      </form>

      <div className="cc-header-right">
        <span role="status" className={pillClass}>
          <span className="cc-live-dot" aria-hidden="true" />
          <span>{pillText}</span>
        </span>

        <div className="cc-account-menu">
          <button
            type="button"
            className="cc-account-trigger"
            aria-expanded={menuExpanded}
            aria-haspopup="menu"
            onClick={() => setMenuExpanded((v) => !v)}
          >
            <span className="cc-avatar" aria-hidden="true">{initials(user?.name)}</span>
            <span className="cc-account-name">{user?.name ?? "Administrator"}</span>
            <IconChevronDown width={16} height={16} />
          </button>

          {menuExpanded && (
            <div className="cc-account-dropdown" role="menu">
              <div className="cc-account-meta">
                <strong>{user?.name ?? "Administrator"}</strong>
                <small>
                  {roleLabel}
                  {user?.rollNumber
                    ? ` · ${user.rollNumber}`
                    : user?.departmentName
                      ? ` · ${user.departmentName}`
                      : ""}
                </small>
              </div>
              <Link role="menuitem" to="/admin/dashboard" onClick={() => setMenuExpanded(false)}>
                Dashboard Overview
              </Link>
              <Link role="menuitem" to="/" onClick={() => setMenuExpanded(false)}>
                Public Home
              </Link>
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                onClick={handleSignOut}
              >
                <IconLogout width={16} height={16} />
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
