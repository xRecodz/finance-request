"use client";

import { motion } from "framer-motion";

export function StatCard({
  label,
  value,
  hint,
  accent = "red",
  highlight = false,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: "red" | "ink" | "green";
  highlight?: boolean;
}) {
  const accentClass =
    accent === "green"
      ? "from-[#0f7a4a]/12 to-transparent"
      : accent === "ink"
        ? "from-sli-ink/8 to-transparent"
        : "from-sli-red/14 to-transparent";

  const borderClass = highlight
    ? accent === "green"
      ? "border-emerald-200/90"
      : accent === "red"
        ? "border-sli-red/25"
        : ""
    : "";

  const valueColorClass = highlight
    ? accent === "green"
      ? "text-emerald-800"
      : accent === "red"
        ? "text-sli-red"
        : "text-sli-ink"
    : "text-sli-ink";

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className={`panel relative flex h-full flex-col justify-between overflow-hidden rounded-2xl p-5 shadow-sm ${borderClass}`}
    >
      <div className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${accentClass}`} />
      <p className="relative text-xs font-semibold uppercase tracking-[0.14em] text-sli-muted">
        {label}
      </p>
      <p
        className={`brand-mark relative mt-2.5 text-2xl font-bold tabular-nums sm:text-3xl ${valueColorClass}`}
      >
        {value}
      </p>
      {hint ? <p className="relative mt-1.5 text-xs text-sli-muted sm:text-sm">{hint}</p> : null}
    </motion.div>
  );
}
