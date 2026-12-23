import { NavLink } from "react-router";
import "./admin-results.css";

export type ResultBadgeVariant =
  | "PROVISIONAL"
  | "PENDING"
  | "READY"
  | "TIED"
  | "NO_VOTES"
  | "RESOLVED"
  | "CONFIRMED"
  | "COMPLETED";

const RESULT_LABELS: Record<ResultBadgeVariant, string> = {
  PROVISIONAL: "Provisional",
  PENDING: "Pending calculation",
  READY: "Calculated · Ready",
  TIED: "Unresolved tie",
  NO_VOTES: "No votes",
  RESOLVED: "Calculated · Leader",
  CONFIRMED: "Confirmed winner",
  COMPLETED: "Completed",
};

export function ResultStatusBadge({ status, label }: { status: string; label?: string }) {
  const normalized = status.toUpperCase() as ResultBadgeVariant;
  const cssKey = status.toLowerCase();
  const display = label ?? RESULT_LABELS[normalized] ?? status.charAt(0) + status.slice(1).toLowerCase().replaceAll("_", " ");
  return (
    <span className={`cc-badge is-${cssKey}`}>
      <span aria-hidden="true" />
      {display}
    </span>
  );
}

export function CategoryBadge({ category }: { category: "KING" | "QUEEN" }) {
  return (
    <span className={`cc-category-pill is-${category.toLowerCase()}`}>
      {category === "KING" ? "King" : "Queen"}
    </span>
  );
}

export function ResultsTabs() {
  return (
    <nav className="cc-results-tabs" aria-label="Results sections">
      <NavLink to="/admin/results" end>Round 1 Results</NavLink>
      <NavLink to="/admin/results/round-2">Round 2 &amp; Runoff</NavLink>
      <NavLink to="/admin/tie-breaks">Tie-break Management</NavLink>
    </nav>
  );
}
