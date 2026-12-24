import { Link, NavLink } from "react-router";
import { History } from "lucide-react";
import { motion } from "framer-motion";
import { getAuthenticatedUser } from "../../services/auth";
import { smoothEase } from "../motion/motion-constants";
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

  const navItems = [
    { to: "/admin/dashboard", label: "Dashboard Overview", icon: <IconDashboard width={20} height={20} /> },
    { to: "/admin/unified", label: "Voting Events", icon: <IconEvent width={20} height={20} /> },
    { to: "/admin/majors", label: "Major Categories", icon: <IconCategory width={20} height={20} /> },
    { to: "/admin/students", label: "User Management", icon: <IconGroup width={20} height={20} /> },
    { to: "/admin/history", label: "Voting History", icon: <History width={20} height={20} /> },
    { to: "/admin/clients", label: "Client Management", icon: <IconSchool width={20} height={20} /> },
    ...(isSuperAdmin
      ? [
          { to: "/admin/admins", label: "Admin Accounts", icon: <IconAdminPanelSettings width={20} height={20} /> },
          { to: "/admin/settings", label: "System Settings", icon: <IconSettings width={20} height={20} /> },
        ]
      : []),
  ];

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
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} onClick={onNavigate}>
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span
                      layoutId="admin-nav-active"
                      className="cc-nav-active-bg"
                      transition={{ duration: 0.22, ease: smoothEase }}
                    />
                  )}
                  <span className="cc-nav-icon">{item.icon}</span>
                  <span>{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="cc-sidebar-footer">
        <strong>2026 University Gala</strong>
        <small>Election Committee Portal</small>
      </div>
    </aside>
  );
}
