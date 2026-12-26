import { useLayoutEffect, type ReactNode } from 'react';

/**
 * Where a view's tools stand in the screen's header row. Browse's belong to Browse (its state and
 * overlays) but must sit in the header's focus group, so a portal would not do: a portal keeps the
 * React context of the place that renders it, and the tools would join the focus tree beside the
 * header instead of inside it. A view hands its tools to the slot, and an outlet inside the
 * header renders them.
 */
export interface ToolsSlot {
  get(): ReactNode;
  set(tools: ReactNode): void;
  subscribe(listener: () => void): () => void;
}

export function createToolsSlot(): ToolsSlot {
  let tools: ReactNode = null;
  const listeners = new Set<() => void>();
  return {
    get: () => tools,
    set(next) {
      tools = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Shows a view's tools in the header while the view is mounted. The element must be memoised. */
export function useTools(slot: ToolsSlot, tools: ReactNode): void {
  // Unmounting is a separate effect: one effect with a cleanup would unmount the tools between two
  // versions and drop the focus.
  useLayoutEffect(() => {
    slot.set(tools);
  }, [slot, tools]);
  useLayoutEffect(() => () => slot.set(null), [slot]);
}
