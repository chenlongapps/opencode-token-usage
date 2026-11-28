import type { Plugin } from "@opencode/plugin/tui";
import { useTerminalDimensions } from "@opentui/solid";
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import type { PerformanceMonitor } from "../../services/performance-monitor.js";
import { fitUsageSummary, formatEstimatedCost, formatRunTime, formatTokens, formatTps } from "../presentation.js";
import { createHover } from "../components/click.js";
import { UsageController } from "../../services/controller.js";
import type { UsageState } from "../../services/controller.js";
import { createSource } from "../../services/source.js";
import type { RuntimeMonitor } from "../../services/runtime-monitor.js";

export function ChildUsageLauncher(props: {
  context: Plugin.Context;
  sessionID: string;
  performance: PerformanceMonitor;
  runtime: RuntimeMonitor;
  register: (controller: UsageController) => () => void;
  open: (state: () => UsageState) => void;
}) {
  const [state, setState] = createSignal<UsageState>({ status: "loading" });
  const controller = new UsageController(
    createSource(props.context.client),
    listener => props.context.data.listen(({ details }) => listener(details)),
    setState,
    80,
    3_000,
    100,
    props.performance,
    false,
    props.runtime,
  );
  const unregister = props.register(controller);
  createEffect(() => {
    controller.select(props.sessionID);
    controller.setRunning(props.context.data.session.status(props.sessionID) === "running");
  });
  onCleanup(() => { controller.dispose(); unregister(); });
  const dimensions = useTerminalDimensions();
  const hover = createHover();
  const runtime = createMemo(() => formatRunTime(state().runtime, true));
  const summary = createMemo(() => {
    const current = state();
    if (!current.summary) return `Token Usage · ${({ loading: "Loading…", ready: "Loading…", stale: "Unavailable", unavailable: "Unavailable · retrying…" })[current.status]}`;
    const context = current.context
      ? `${formatTokens(current.context.used)} / ${formatTokens(current.context.limit)} (${current.context.percent.toFixed(1)}%)`
      : "—";
    const cost = formatEstimatedCost(current.summary.cost, current.summary.costStatus) ?? "—";
    return fitUsageSummary([
      ["Context", context], ["Total", formatTokens(current.summary.total)], ["Cost", cost],
      ["Time", runtime()], ["TPS", formatTps(current.performance)],
    ], Math.max(20, dimensions().width - 8), current.status === "stale");
  });

  return (
    <box flexDirection="row" justifyContent="flex-end" paddingRight={2} flexShrink={0}>
      <text fg={hover.hovered() ? props.context.theme.text.base : props.context.theme.text.muted} wrapMode="none" onMouseUp={event => {
        if (event.button === 0) props.open(state);
      }} {...hover.handlers}>{summary()}</text>
    </box>
  );
}