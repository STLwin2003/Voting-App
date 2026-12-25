import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";
import { History } from "lucide-react";
import { motion } from "framer-motion";
import { getAuthenticatedUser } from "../../services/auth";
import { smoothEase } from "../motion/motion-constants";
import {
  CrownCrest,
  IconAdminPanelSettings,
  IconBarChart,
  IconCategory,
  IconDashboard,
  IconEvent,
  IconGroup,
  IconSchool,
  IconSettings,
} from "../icons/StitchIcons";

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

export function AdminSidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const user = getAuthenticatedUser();
  const isSuperAdmin = user?.role === "SUPER_ADMIN";

  const navGroups: NavGroup[] = [
    {
      heading: "Overview",
      items: [
        { to: "/admin/dashboard", label: "Dashboard Overview", icon: <IconDashboard width={20} height={20} /> },
      ],
    },
    {
      heading: "Elections",
      items: [
        { to: "/admin/unified", label: "Voting Events", icon: <IconEvent width={20} height={20} /> },
        { to: "/admin/leaderboard", label: "Live Results", icon: <IconBarChart width={20} height={20} /> },
        { to: "/admin/history", label: "Voting History", icon: <History width={20} height={20} /> },
      ],
    },
    {
      heading: "Management",
      items: [
        { to: "/admin/majors", label: "Major Categories", icon: <IconCategory width={20} height={20} /> },
        { to: "/admin/students", label: "User Management", icon: <IconGroup width={20} height={20} /> },
        { to: "/admin/clients", label: "Client Management", icon: <IconSchool width={20} height={20} /> },
      ],
    },
    ...(isSuperAdmin
      ? [
          {
            heading: "System",
            items: [
              { to: "/admin/admins", label: "Admin Accounts", icon: <IconAdminPanelSettings width={20} height={20} /> },
              { to: "/admin/settings", label: "System Settings", icon: <IconSettings width={20} height={20} /> },
            ],
          },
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

        <nav className="cc-nav-groups" aria-label="Admin navigation">
          {navGroups.map((group) => (
            <div key={group.heading} className="cc-nav-group">
              <span className="cc-nav-group-label">{group.heading}</span>
              <div className="cc-nav-group-links">
                {group.items.map((item) => (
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
              </div>
            </div>
          ))}
        </nav>
      </div>
    </aside>
  );
}
