import type { Plugin } from "@opencode/plugin/tui";
import { createMemo, For, Show } from "solid-js";
import type { UsageState } from "../../services/controller.js";
import { formatStatus, usageRows } from "../presentation.js";
import { createClickHandlers, createHover } from "./click.js";

export function UsageView(props: {
  context: Plugin.Context;
  state: () => UsageState;
  hideTitle?: boolean;
  openDetails?: () => void;
}) {
  const titleClick = createClickHandlers(
    () => props.openDetails?.(),
    () => !!props.context.renderer.getSelection()?.getSelectedText(),
  );
  const titleHover = createHover();
  const rows = createMemo(() => usageRows(props.state().summary, props.state().context, props.state().performance, props.state().runtime));
  const performanceStart = createMemo(() => rows().findIndex(([label]) => label === "Run Time" || label === "TPS" || label === "TTFT"));
  const status = () => formatStatus(props.state().status);

  return (
    <box flexDirection="column" marginTop={props.hideTitle ? 0 : 1} flexShrink={0}>
      <Show when={!props.hideTitle}>
        <box
          flexShrink={0}
          backgroundColor={titleHover.hovered() ? props.context.theme.background.action.primary.hovered : "transparent"}
          {...titleHover.handlers}
        >
          <text fg={props.context.theme.text.base} {...titleClick}><b>Token Usage</b></text>
        </box>
      </Show>
      <Show when={props.state().status !== "ready"}>
        <text fg={props.context.theme.text.muted}>{status()}</text>
      </Show>
      <For each={rows()}>{(row, index) => (
        <box flexDirection="row" justifyContent="space-between" marginTop={index() === performanceStart() ? 1 : 0}>
          <text fg={props.context.theme.text.muted}>{row[0]}</text>
          <text fg={props.context.theme.text.muted}>{row[1]}</text>
        </box>
      )}</For>
    </box>
  );
}