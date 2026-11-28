import type { MouseEvent } from "@opentui/core";
import { createSignal } from "solid-js";

type ClickEvent = Pick<MouseEvent, "button" | "x" | "y" | "stopPropagation">;

/** Hover state for clickable text, matching the host's muted-to-base highlight. */
export function createHover() {
  const [hovered, setHovered] = createSignal(false);
  return {
    hovered,
    handlers: {
      onMouseOver() {
        setHovered(true);
      },
      onMouseOut() {
        setHovered(false);
      },
    },
  };
}

/** Text mouse-up can be marked isDragging even for a plain click by OpenTUI selection. */
export function createClickHandlers(open: () => void, hasSelection: () => boolean) {
  let pressed: { x: number; y: number } | undefined;
  return {
    onMouseDown(event: ClickEvent) {
      pressed = event.button === 0 ? { x: event.x, y: event.y } : undefined;
    },
    onMouseDrag() {
      pressed = undefined;
    },
    onMouseUp(event: ClickEvent) {
      const start = pressed;
      pressed = undefined;
      if (event.button !== 0 || !start || event.x !== start.x || event.y !== start.y || hasSelection()) return;
      event.stopPropagation();
      open();
    },
  };
}
