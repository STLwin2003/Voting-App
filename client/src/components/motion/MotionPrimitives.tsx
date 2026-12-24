import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { smoothEase } from "./motion-constants";

export function AdminPageTransition({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: smoothEase }}
      className={className}
      style={{ display: "flex", flexDirection: "column", gap: "inherit", width: "100%" }}
    >
      {children}
    </motion.div>
  );
}

export function MotionKpiCard({
  children,
  index = 0,
  className = "",
}: {
  children: ReactNode;
  index?: number;
  className?: string;
}) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index * 0.04, 0.2), ease: smoothEase }}
      className={className}
    >
      {children}
    </motion.article>
  );
}
