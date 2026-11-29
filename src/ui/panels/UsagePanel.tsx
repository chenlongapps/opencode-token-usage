import type { Plugin } from "@opencode/plugin/tui";
import { createEffect, createSignal, onCleanup } from "solid-js";
import type { PerformanceMonitor } from "../../services/performance-monitor.js";
import { UsageController } from "../../services/controller.js";
import type { UsageState } from "../../services/controller.js";
import { createSource } from "../../services/source.js";
import type { RuntimeMonitor } from "../../services/runtime-monitor.js";
import { UsageView } from "../components/UsageView.js";

export function UsagePanel(props: {
  context: Plugin.Context;
  sessionID: string;
  performance: PerformanceMonitor;
  runtime: RuntimeMonitor;
  register: (controller: UsageController) => () => void;
  open: (sessionID: string) => void;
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

  return <UsageView context={props.context} state={state} sessionID={props.sessionID} openDetails={() => props.open(props.sessionID)} />;
}