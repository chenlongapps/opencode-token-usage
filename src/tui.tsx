import { Plugin } from "@opencode/plugin/tui";
import { Show } from "solid-js";
import type { UsageController } from "./services/controller.js";
import type { UsageState } from "./services/controller.js";
import { ContextSourceRpc } from "./services/context/context-rpc.js";
import { PerformanceMonitor } from "./services/performance-monitor.js";
import { RuntimeMonitor } from "./services/runtime-monitor.js";
import { createSource } from "./services/source.js";
import { ChildUsageDialog } from "./ui/dialogs/ChildUsageDialog.js";
import { UsageDialog } from "./ui/dialogs/UsageDialog.js";
import { ChildUsageLauncher } from "./ui/panels/ChildUsageLauncher.js";
import { UsagePanel } from "./ui/panels/UsagePanel.js";

export default Plugin.define({
  id: "opencode-token-usage.tui",
  setup(context) {
    const performance = new PerformanceMonitor(
      listener => context.data.listen(({ details }) => listener(details)),
      { active: createSource(context.client).active },
    );
    const runtime = new RuntimeMonitor(listener => context.data.listen(({ details }) => listener(details)));
    const synchronizeRuntime = () => void runtime.synchronize(signal => context.client.rpc(ContextSourceRpc).clock({}, {
      location: context.location ?? context.data.location.default(), signal,
    }));
    synchronizeRuntime();
    const stopClockSync = context.data.on("server.connected", synchronizeRuntime);
    const controllers = new Set<UsageController>();
    const register = (controller: UsageController) => {
      controllers.add(controller);
      return () => { controllers.delete(controller); };
    };
    const openUsage = (sessionID: string) => {
      context.ui.dialog.show(() => <UsageDialog context={context} sessionID={sessionID} performance={performance} runtime={runtime} register={register} />);
      context.ui.dialog.set({ size: "large", centered: true });
    };
    const remove = context.ui.slot({
      append: "sidebar.content",
      render: props => <UsagePanel context={context} sessionID={props.sessionID} performance={performance} runtime={runtime} register={register} open={openUsage} />,
    });
    const openChildUsage = (state: () => UsageState) => {
      context.ui.dialog.show(() => <ChildUsageDialog context={context} state={state} />);
      context.ui.dialog.set({ size: "medium", centered: true });
    };
    // Child sessions do not mount the sidebar; keep one live summary above the composer.
    const removeChild = context.ui.slot({
      append: "session.composer.top",
      render: props => (
        <Show when={context.data.session.get(props.sessionID)?.parentID}>
          <ChildUsageLauncher
            context={context}
            sessionID={props.sessionID}
            performance={performance}
            runtime={runtime}
            register={register}
            open={openChildUsage}
          />
        </Show>
      ),
    });
    const removeCommand = context.ui.slot({
      append: "app",
      render: () => {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [{
            id: "opencode-token-usage.show",
            title: "Token usage",
            group: "Session",
            palette: true,
            slash: { name: "token-usage" },
            enabled: () => context.ui.router.current().type === "session",
            run: () => {
              const route = context.ui.router.current();
              if (route.type !== "session") return;
              openUsage(route.sessionID);
            },
          }],
        }));
        return null;
      },
    });
    return () => {
      for (const controller of controllers) controller.dispose();
      controllers.clear();
      remove();
      removeChild();
      removeCommand();
      performance.dispose();
      runtime.dispose();
      stopClockSync();
    };
  },
});