import { Link, NavLink } from "react-router";
import { getAuthenticatedUser } from "../../services/auth";
import {
  CrownCrest,
  IconAdminPanelSettings,
  IconCategory,
  IconDashboard,
  IconEvent,
  IconGroup,
  IconSchool,
  IconSettings,
} from "../icons/StitchIcons";

export function AdminSidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const user = getAuthenticatedUser();
  const isSuperAdmin = user?.role === "SUPER_ADMIN";

  return (
    <aside id="cc-admin-sidebar" className={`cc-sidebar${open ? " is-open" : ""}`}>
      <div className="cc-sidebar-top">
        <Link className="cc-sidebar-brand" to="/admin/dashboard" onClick={onNavigate}>
          <span className="cc-brand-seal" aria-hidden="true">
            <CrownCrest width={20} height={20} />
          </span>
          <span>
            <strong>King &amp; Queen</strong>
            <small>Admin Console</small>
          </span>
        </Link>

        <nav aria-label="Admin navigation">
          <NavLink to="/admin/dashboard" onClick={onNavigate}>
            <span className="cc-nav-icon"><IconDashboard width={20} height={20} /></span>
            <span>Dashboard Overview</span>
          </NavLink>
          <NavLink to="/admin/unified" onClick={onNavigate}>
            <span className="cc-nav-icon"><IconEvent width={20} height={20} /></span>
            <span>Events &amp; Majors</span>
          </NavLink>
          <NavLink to="/admin/majors" onClick={onNavigate}>
            <span className="cc-nav-icon"><IconCategory width={20} height={20} /></span>
            <span>Major Categories</span>
          </NavLink>
          <NavLink to="/admin/students" onClick={onNavigate}>
            <span className="cc-nav-icon"><IconGroup width={20} height={20} /></span>
            <span>User Management</span>
          </NavLink>
          <NavLink to="/admin/clients" onClick={onNavigate}>
            <span className="cc-nav-icon"><IconSchool width={20} height={20} /></span>
            <span>Client Management</span>
          </NavLink>
          {isSuperAdmin && (
            <NavLink to="/admin/admins" onClick={onNavigate}>
              <span className="cc-nav-icon"><IconAdminPanelSettings width={20} height={20} /></span>
              <span>Admin Accounts</span>
            </NavLink>
          )}
          {isSuperAdmin && (
            <NavLink to="/admin/settings" onClick={onNavigate}>
              <span className="cc-nav-icon"><IconSettings width={20} height={20} /></span>
              <span>System Settings</span>
            </NavLink>
          )}
        </nav>
      </div>

      <div className="cc-sidebar-footer">
        <strong>2026 University Gala</strong>
        <small>Election Committee Portal</small>
      </div>
    </aside>
  );
}
