import { useState, type ReactNode } from "react";
import { AdminSidebar } from "./AdminSidebar";
import { AdminHeader } from "./AdminHeader";
import "./admin.css";

export function AdminLayout({ title, children }: { title: string; children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  return <div className="cc-admin">
    <AdminSidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} />
    <div className="cc-admin-workspace">
      <AdminHeader title={title} menuOpen={menuOpen} onMenuToggle={() => setMenuOpen(!menuOpen)} />
      <main className="cc-admin-main">{children}</main>
    </div>
  </div>;
}
