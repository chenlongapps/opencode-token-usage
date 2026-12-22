import type { PerformanceSummary } from "../core/performance.js";
import type { RuntimeSummary } from "../core/runtime.js";
import { incoming } from "../core/usage.js";
import type { AppliedRates, ContextUsage, CostStatus, RequestDetails, Summary } from "../core/types.js";
import { sourceLabels } from "../services/context/context-sources.js";
import type { ContextSources } from "../services/context/context-sources.js";

const safe = (n: number | undefined) => n !== undefined && Number.isFinite(n) ? Math.max(0, n) : 0;

const statusLabels = {
  loading: "Loading…", ready: "", stale: "Not updated · retrying…", unavailable: "Unavailable · retrying…",
} as const;

export const formatStatus = (status: keyof typeof statusLabels) => statusLabels[status];

export function formatTokens(value: number): string {
  return Math.round(safe(value)).toLocaleString("en-US");
}

/** Native sub-minute precision; longer durations keep compact, readable units. */
export function formatDuration(milliseconds: number, compact = false): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "—";
  if (milliseconds === 0) return "0s";
  if (milliseconds < 1_000) return `${milliseconds}ms`;
  if (milliseconds < 60_000) return `${(milliseconds / 1_000).toFixed(1)}s`;
  const seconds = Math.floor(milliseconds / 1_000);
  const hours = Math.floor(seconds / 3_600), minutes = Math.floor(seconds / 60) % 60, rest = seconds % 60;
  if (hours > 0) return compact ? `${hours}h${minutes}m${rest}s` : `${hours}h ${String(minutes).padStart(2, "0")}m ${String(rest).padStart(2, "0")}s`;
  if (minutes > 0) return compact ? `${minutes}m${rest}s` : `${minutes}m ${String(rest).padStart(2, "0")}s`;
  return `${rest}s`;
}

/** Hide confirmed zero totals, but preserve unavailable and stale timing. */
export function formatRunTime(runtime?: RuntimeSummary, compact = false): string | undefined {
  if (runtime?.milliseconds === undefined) return "—";
  const estimated = runtime.estimatedMilliseconds !== undefined;
  const milliseconds = runtime.estimatedMilliseconds ?? runtime.milliseconds;
  if (runtime.status === "ready" && milliseconds === 0) return undefined;
  const duration = formatDuration(milliseconds, compact);
  const time = estimated && duration !== "—" ? `~${duration}` : duration;
  return runtime.status === "stale" ? `${time} · ${compact ? "stale" : "Not updated"}` : time;
}

/** Preserve session-local time on narrow terminals without adding composer height. */
export function fitUsageSummary(fields: readonly (readonly [string, string | undefined])[], width: number, stale = false): string {
  let visible = fields.filter((field): field is readonly [string, string] => field[1] !== undefined);
  const suffix = stale ? " · Not updated" : "";
  const render = (title: string) => `${[title, ...visible.map(([label, value]) => `${label} ${value}`)].join(" · ")}${suffix}`;
  for (const label of ["TPS", "Context", "Cost", "Total"]) {
    if (render("Token Usage").length <= width) return render("Token Usage");
    // Keep a useful metric even when the zero-time field is hidden.
    if (visible.length > 1) visible = visible.filter(([name]) => name !== label);
  }
  if (render("Token Usage").length <= width) return render("Token Usage");
  if (render("Usage").length <= width) return render("Usage");
  // Remove the title before clipping any value; retain time when it is present.
  return `${visible.map(([label, value]) => `${label} ${value}`).join(" · ")}${stale ? " · stale" : ""}`.slice(0, Math.max(0, width));
}

export const formatCost = (value: number) => {
  const amount = safe(value);
  if (amount === 0) return "$0.00";
  if (amount < 0.001) return "<$0.001";
  return `$${amount.toFixed(amount > 0.01 ? 2 : 3)}`;
};

export function formatEstimatedCost(cost: number, status: CostStatus): string | undefined {
  if (status === "empty") return undefined;
  if (status === "unavailable") return "—";
  return `${formatCost(cost)}${status === "partial" ? " · partial" : ""}`;
}

/** Per-million rates need more precision than a rounded total cost. */
export function formatRate(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) return "—";
  if (value === 0) return "$0.00";
  const decimal = value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 12 });
  return `$${decimal === "0.00" ? value.toExponential(2) : decimal}`;
}

export function formatRateTier(value: Pick<AppliedRates, "lowerExclusive" | "upperInclusive">): string {
  const lower = value.lowerExclusive, upper = value.upperInclusive;
  if (lower === undefined && upper === undefined) return "all incoming sizes";
  if (lower === undefined) return `≤${formatTokens(upper!)} incoming`;
  if (upper === undefined) return `>${formatTokens(lower)} incoming`;
  return `>${formatTokens(lower)} to ≤${formatTokens(upper)} incoming`;
}

export function rateRows(value: AppliedRates): readonly (readonly [string, string])[] {
  const rates = value.rates;
  return [
    ["Input", formatRate(rates.input)], ["Output", formatRate(rates.output)],
    ["Reasoning", formatRate(rates.reasoning)], ["Cache Read", formatRate(rates.cacheRead)],
    ["Cache Write", formatRate(rates.cacheWrite)],
  ];
}

/** Compact display for scan-first views: 812, 139.4K, 3.70M. Detailed views keep formatTokens. */
export function formatCompact(value: number): string {
  const n = safe(value);
  if (n < 1_000) return String(Math.round(n));
  const k = n / 1_000;
  return k >= 999.95 ? `${(n / 1_000_000).toFixed(2)}M` : `${k.toFixed(1)}K`;
}

/** Splits a percentage into filled and empty cell counts for a plain-text bar. */
export function bar(percent: number, width: number): { filled: number; empty: number } {
  const size = Math.max(0, Math.floor(width));
  const filled = Math.max(0, Math.min(size, Math.round(percent / 100 * size)));
  return { filled, empty: size - filled };
}

/**
 * One model request: the five categories of the last assistant call plus its cache rate.
 * Compact mode hides zero rows and drops percentages; detailed mode keeps both.
 */
export function requestRows(details: RequestDetails, compact: boolean): readonly (readonly [string, string])[] {
  const t = details.tokens;
  const rows = ([
    ["Input", t.input], ["Output", t.output], ["Reasoning", t.reasoning],
    ["Cache Read", t.cache.read], ["Cache Write", t.cache.write],
  ] as const).filter(([, count]) => !compact || count > 0);
  const incomingTokens = incoming(t);
  return [
    ...rows.map(([label, count]) => [
      label,
      compact ? formatCompact(count) : `${formatTokens(count)} (${(count / details.total * 100).toFixed(1)}%)`,
    ] as const),
    ["Cache Rate", `${(incomingTokens ? t.cache.read / incomingTokens * 100 : 0).toFixed(1)}%`] as const,
  ];
}

/** Tree summary rows for the dialog's detailed Session view, calls included. */
export function summaryRows(summary: Summary): readonly (readonly [string, string])[] {
  return [
    ["Steps", formatTokens(summary.steps)], ["Calls", formatTokens(summary.calls)],
    ...usageRows(summary).filter(([label]) => label !== "Steps"),
  ];
}

/** `1 step` reads better than `1 steps` in the dialog's single-line summaries. */
export const countLabel = (value: number, noun: string) => `${formatTokens(value)} ${noun}${value === 1 ? "" : "s"}`;

export function formatTps(performance?: PerformanceSummary): string | undefined {
  const tps = performance?.tps;
  if (tps === undefined || !Number.isFinite(tps)) return undefined;
  return `${performance?.tpsEstimated ? "~" : ""}${tps > 0 && tps < 0.1 ? "<0.1" : Math.max(0, tps).toFixed(1)} tok/s`;
}

/**
 * Tree totals shared by the sidebar and the dialog's Session view. `Overall Cache Rate`
 * is token-weighted over the whole tree; requestRows keeps its single-call `Cache Rate`.
 */
export function usageRows(summary?: Summary, context?: ContextUsage, performance?: PerformanceSummary, runtime?: RuntimeSummary): readonly (readonly [string, string])[] {
  const t = summary?.tokens;
  const number = (value?: number) => value === undefined ? "—" : formatTokens(value);
  const rows: Array<readonly [string, string]> = [];
  if (context) rows.push(["Context", `${formatTokens(context.used)} / ${formatTokens(context.limit)} (${context.percent.toFixed(1)}%)`]);
  rows.push(
    ["Steps", number(summary?.steps)],
    ["Input", number(t?.input)], ["Output", number(t?.output)], ["Reasoning", number(t?.reasoning)],
    ["Cache Read", number(t?.cache.read)],
  );
  if (t && t.cache.write > 0) rows.push(["Cache Write", number(t.cache.write)]);
  rows.push(
    ["Overall Cache Rate", summary ? `${(summary.cacheRate * 100).toFixed(1)}%` : "—"],
    ["Total", number(summary?.total)],
  );
  const cost = summary && formatEstimatedCost(summary.cost, summary.costStatus);
  if (cost !== undefined) rows.push(["Est. Cost", cost]);
  const tps = formatTps(performance);
  if (tps !== undefined) rows.push(["TPS", tps]);
  if (performance?.ttft !== undefined && Number.isFinite(performance.ttft)) {
    rows.push(["TTFT", `${(Math.max(0, performance.ttft) / 1_000).toFixed(1)}s`]);
  }
  const time = runtime && formatRunTime(runtime);
  if (time !== undefined) rows.push(["Run Time", time]);
  return rows;
}

export interface BreakdownRow {
  label: string;
  tokens: number;
  percent: number;
}

/**
 * Presentation rows for the estimated sources, largest first. Compact mode merges the
 * two tool families into one `Tools` row and hides empty rows; detailed mode keeps the
 * six stored labels apart, including zeroes.
 */
export function breakdownRows(sources: ContextSources, detailed: boolean): readonly BreakdownRow[] {
  const t = sources.tokens;
  const entries: readonly (readonly [string, number])[] = detailed
    ? sourceLabels.map(label => [label, t[label]] as const)
    : [["Messages", t.Messages], ["Tools", t["System Tools"] + t["MCP Tools"]],
      ["System Prompt", t["System Prompt"]], ["Skills", t.Skills], ["Other", t.Other]] as const;
  const sum = sourceLabels.reduce((total, label) => total + t[label], 0);
  return entries
    .filter(([, tokens]) => detailed || tokens > 0)
    .map(([label, tokens]) => ({ label, tokens, percent: sum ? tokens / sum * 100 : 0 }))
    .sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label));
}