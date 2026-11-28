import type { Plugin } from "@opencode/plugin/tui";
import { useTerminalDimensions } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js";
import type { PerformanceMonitor } from "../../services/performance-monitor.js";
import { formatCompact, formatRunTime, formatStatus, formatTokens } from "../presentation.js";
import { createHover } from "../components/click.js";
import { UsageController } from "../../services/controller.js";
import type { UsageState } from "../../services/controller.js";
import { createSource } from "../../services/source.js";
import type { RuntimeMonitor } from "../../services/runtime-monitor.js";
import { ByModelSection, ContextBreakdownSection, ContextWindowSection, LastRequestSection, SessionSection } from "./sections.js";

export function UsageDialog(props: {
  context: Plugin.Context;
  sessionID: string;
  performance: PerformanceMonitor;
  runtime: RuntimeMonitor;
  register: (controller: UsageController) => () => void;
}) {
  const [state, setState] = createSignal<UsageState>({ status: "loading" });
  const [detailed, setDetailed] = createSignal(false);
  const dimensions = useTerminalDimensions();
  const controller = new UsageController(
    createSource(props.context.client),
    listener => props.context.data.listen(({ details }) => listener(details)),
    setState, 80, 3_000, 100, props.performance, true, props.runtime,
  );
  const unregister = props.register(controller);
  controller.select(props.sessionID);
  createEffect(() => controller.setRunning(props.context.data.session.status(props.sessionID) === "running"));
  onCleanup(() => { controller.dispose(); unregister(); });

  let scroll: ScrollBoxRenderable | undefined;
  const toggleDetails = () => { setDetailed(value => !value); };
  props.context.keymap.layer(() => ({
    mode: "modal",
    commands: [
      { bind: "up", title: "Scroll usage up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll usage down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous usage page", group: "Dialog", run: () => scroll?.scrollBy(-10) },
      { bind: "pagedown", title: "Next usage page", group: "Dialog", run: () => scroll?.scrollBy(10) },
      { bind: "home", title: "First usage row", group: "Dialog", run: () => scroll?.scrollTo(0) },
      { bind: "end", title: "Last usage row", group: "Dialog", run: () => scroll?.scrollTo(Infinity) },
      { bind: "d", title: "Toggle usage details", group: "Dialog", run: toggleDetails },
    ],
  }));

  const theme = () => props.context.theme.text;
  const escHover = createHover();
  const detailsHover = createHover();
  const context = createMemo(() => state().context);
  const runtime = createMemo(() => formatRunTime(state().runtime));
  const request = createMemo(() => state().details?.request);
  const requestTime = createMemo(() => {
    const time = request()?.time;
    return time === undefined ? undefined : new Date(time).toLocaleTimeString();
  });
  const models = createMemo(() => state().details?.models ?? []);
  const sources = createMemo(() => state().details?.sources);
  // The host gives this dialog a fixed width; keep every row inside that content box.
  const width = createMemo(() => Math.max(24, Math.min(88, dimensions().width - 2) - 4));
  const windowBar = createMemo(() => Math.max(8, Math.min(48, width() - 16)));
  const breakdownBar = createMemo(() => Math.max(6, Math.min(20, width() - 46)));
  const pairColumns = createMemo(() => width() >= 44);
  const compact = () => !detailed();
  const number = (value: number) => compact() ? formatCompact(value) : formatTokens(value);
  const status = () => formatStatus(state().status);

  // The body never repeats the model name: one identity line carries the session and models.
  const identity = createMemo(() => {
    const title = state().details?.sessionTitle;
    const active = models().length > 1 ? `${models().length} models` : state().model;
    return [title, active].filter(Boolean).join(" · ");
  });

  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text fg={theme().base}><b>Token Usage</b></text>
        <text fg={escHover.hovered() ? theme().base : theme().muted} onMouseUp={() => props.context.ui.dialog.clear()} {...escHover.handlers}>esc</text>
      </box>
      <Show when={identity()}>
        <text fg={theme().muted} wrapMode="word">{identity()}</text>
      </Show>
      <Show when={state().status !== "ready"}>
        <text fg={theme().muted}>{status()}</text>
      </Show>
      <Show when={state().summary}>
        <scrollbox
          ref={(value: ScrollBoxRenderable) => { scroll = value; }}
          maxHeight={Math.max(3, dimensions().height - Math.floor(dimensions().height / 4) - 8)}
          contentOptions={{ minHeight: 0 }}
          scrollbarOptions={{ visible: false }}
        >
          <box gap={1}>
            <ContextWindowSection theme={theme} context={context} number={number} barWidth={windowBar} />
            <LastRequestSection theme={theme} request={request} time={requestTime} compact={compact} pairColumns={pairColumns} />
            <ContextBreakdownSection theme={theme} sources={sources} detailed={detailed} number={number} barWidth={breakdownBar} />
            <SessionSection theme={theme} summary={() => state().summary} runtime={runtime} detailed={detailed} />
            <ByModelSection theme={theme} models={models} detailed={detailed} number={number} pairColumns={pairColumns} />
          </box>
        </scrollbox>
      </Show>
      <box flexDirection="row">
        <text fg={theme().muted}>↑/↓ scroll · </text>
        <text fg={detailsHover.hovered() ? theme().base : theme().muted} onMouseUp={event => {
          if (event.button === 0) toggleDetails();
        }} {...detailsHover.handlers}>d details</text>
        <text fg={theme().muted}> · esc close</text>
      </box>
    </box>
  );
}