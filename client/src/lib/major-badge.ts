import type { CSSProperties } from "react";

export type MajorBadgeColor = "green" | "blue" | "white" | "yellow" | "black";
export type MajorBadgeStyle = MajorBadgeColor | "gold" | "navy" | "emerald";

export const MAJOR_BADGE_COLORS: ReadonlyArray<{ value: MajorBadgeColor; label: string }> = [
  { value: "green", label: "Green" },
  { value: "blue", label: "Blue" },
  { value: "white", label: "White" },
  { value: "yellow", label: "Yellow" },
  { value: "black", label: "Black" },
];

export const ALL_MAJOR_BADGE_STYLES: ReadonlySet<string> = new Set([
  "green",
  "blue",
  "white",
  "yellow",
  "black",
  "gold",
  "navy",
  "emerald",
]);

export function normalizeMajorBadgeColor(
  style: string | null | undefined,
): MajorBadgeColor {
  if (style === "green" || style === "emerald") return "green";
  if (style === "blue") return "blue";
  if (style === "white") return "white";
  if (style === "yellow" || style === "gold") return "yellow";
  if (style === "black" || style === "navy") return "black";
  return "green";
}

export function getMajorBadgeColors(style: string | null | undefined): {
  color: MajorBadgeColor;
  background: string;
  text: string;
  border: string;
} {
  const normalized = normalizeMajorBadgeColor(style);
  switch (normalized) {
    case "green":
      return { color: "green", background: "#16a34a", text: "#ffffff", border: "1px solid #16a34a" };
    case "blue":
      return { color: "blue", background: "#2563eb", text: "#ffffff", border: "1px solid #2563eb" };
    case "white":
      return { color: "white", background: "#ffffff", text: "#0f172a", border: "1.5px solid #0f172a" };
    case "yellow":
      return { color: "yellow", background: "#facc15", text: "#1b1c1a", border: "1px solid #eab308" };
    case "black":
      return { color: "black", background: "#0f172a", text: "#ffffff", border: "1px solid #0f172a" };
  }
}

export function getMajorBadgeStyle(style: string | null | undefined): CSSProperties {
  const meta = getMajorBadgeColors(style);
  return {
    backgroundColor: meta.background,
    color: meta.text,
    border: meta.border,
  };
}
