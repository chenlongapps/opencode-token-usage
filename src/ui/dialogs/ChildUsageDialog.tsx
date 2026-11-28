import type { Plugin } from "@opencode/plugin/tui";
import { useTerminalDimensions } from "@opentui/solid";
import type { ScrollBoxRenderable } from "@opentui/core";
import type { UsageState } from "../../services/controller.js";
import { createHover } from "../components/click.js";
import { UsageView } from "../components/UsageView.js";

export function ChildUsageDialog(props: {
  context: Plugin.Context;
  state: () => UsageState;
}) {
  const dimensions = useTerminalDimensions();
  const hover = createHover();
  let scroll: ScrollBoxRenderable | undefined;
  props.context.keymap.layer(() => ({
    mode: "modal",
    commands: [
      { bind: "up", title: "Scroll usage up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll usage down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous usage page", group: "Dialog", run: () => scroll?.scrollBy(-10) },
      { bind: "pagedown", title: "Next usage page", group: "Dialog", run: () => scroll?.scrollBy(10) },
    ],
  }));

  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={props.context.theme.text.base}><b>Token Usage</b></text>
        <text fg={hover.hovered() ? props.context.theme.text.base : props.context.theme.text.muted} onMouseUp={() => props.context.ui.dialog.clear()} {...hover.handlers}>esc</text>
      </box>
      <scrollbox
        ref={(value: ScrollBoxRenderable) => { scroll = value; }}
        maxHeight={Math.max(3, dimensions().height - 8)}
        contentOptions={{ minHeight: 0 }}
        scrollbarOptions={{ visible: false }}
      >
        <UsageView context={props.context} state={props.state} hideTitle />
      </scrollbox>
      <text fg={props.context.theme.text.muted}>↑/↓ scroll · esc close</text>
    </box>
  );
}