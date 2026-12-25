import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { smoothEase } from "../motion/motion-constants";
import { TABLE_PAGE_SIZE } from "./pagination";

export function StatusBadge(props: { active: boolean } | { status: "DRAFT" | "ACTIVE" | "PENDING" | "COMPLETED" | "ARCHIVED" | "READY" | "RUNNING" | "PAUSED" | "CANCELLED" | "SUSPENDED" }) {
  const status = "active" in props ? (props.active ? "ACTIVE" : "ARCHIVED") : props.status;
  const label = "active" in props ? (props.active ? "Active" : "Inactive") :
    status.charAt(0) + status.slice(1).toLowerCase();
  return <span className={`cc-badge is-${status.toLowerCase()}${"active" in props && !props.active ? " is-inactive" : ""}`}>
    <span aria-hidden="true" />{label}
  </span>;
}

export function TablePagination({
  page,
  total,
  pageSize = TABLE_PAGE_SIZE,
  onPageChange,
  disabled = false,
  label = "Table pagination",
}: {
  page: number;
  total: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  if (total <= pageSize) return null;
  const totalPages = Math.ceil(total / pageSize);
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);
  return (
    <nav className="cc-pagination" aria-label={label}>
      <span className="cc-tabular">
        Showing {start}–{end} of {total} · Page {safePage} of {totalPages}
      </span>
      <div>
        <button
          className="cc-secondary"
          type="button"
          disabled={disabled || safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
        >
          Previous
        </button>
        <button
          className="cc-secondary"
          type="button"
          disabled={disabled || safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
        >
          Next
        </button>
      </div>
    </nav>
  );
}

export function DataTable({ children, label }: { children: ReactNode; label: string }) {
  return <div className="cc-table-wrap"><table className="cc-table" aria-label={label}>{children}</table></div>;
}

export function LoadingState({ children }: { children: ReactNode }) {
  return <p className="cc-state" role="status">{children}</p>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="cc-state">{children}</p>;
}

export function ErrorState({ children }: { children: ReactNode }) {
  return <p className="cc-error" role="alert">{children}</p>;
}

function Modal({ title, onClose, drawer, className, children }: {
  title: string; onClose: () => void; drawer?: boolean; className?: string; children: ReactNode;
}) {
  const titleId = drawer ? "cc-drawer-title" : "cc-confirm-title";
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.documentElement.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return createPortal(
    <motion.div
      className={`cc-motion-backdrop${drawer ? " is-drawer" : ""}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`${drawer ? "cc-drawer cc-motion-drawer" : "cc-confirm cc-motion-confirm"}${className ? ` ${className}` : ""}`}
        initial={drawer ? { x: "100%", opacity: 0.9 } : { scale: 0.96, opacity: 0, y: 8 }}
        animate={drawer ? { x: 0, opacity: 1 } : { scale: 1, opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: smoothEase }}
      >
        <div className="cc-dialog-content">
          <div className="cc-dialog-heading">
            <h2 id={titleId}>{title}</h2>
            <button className="cc-icon-button" type="button" aria-label="Close" onClick={onClose}>×</button>
          </div>
          {children}
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

export function FormDrawer({ title, onClose, className, children }: { title: string; onClose: () => void; className?: string; children: ReactNode }) {
  return <Modal title={title} onClose={onClose} drawer className={className}>{children}</Modal>;
}

export function ConfirmDialog({ title, children, onCancel, onConfirm }: {
  title: string; children: ReactNode; onCancel: () => void; onConfirm: () => void;
}) {
  return <Modal title={title} onClose={onCancel}>
    <p className="cc-dialog-description">{children}</p>
    <div className="cc-dialog-actions">
      <button className="cc-secondary" type="button" onClick={onCancel}>Cancel</button>
      <button className="cc-primary" type="button" onClick={onConfirm}>Confirm</button>
    </div>
  </Modal>;
}
