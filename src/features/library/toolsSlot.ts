import type { ReactNode } from 'react';

/**
 * Where Browse's tools stand in the screen's header row. The tools belong to Browse (its state and
 * overlays) but must sit in the header's focus group, so a portal would not do: a portal keeps the
 * React context of the place that renders it, and the tools would join the focus tree beside the
 * header instead of inside it. Browse hands its tools to the slot, and an outlet inside the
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
