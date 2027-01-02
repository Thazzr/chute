import { createContext, useContext, useLayoutEffect, useRef, type Context } from 'react';

/** Answers Back for the content of a tab: true when it closed something, false to let the shell act. */
export type ContentBack = () => boolean;

/** A screen's slot for the Back handler of what is open in it; null while nothing is registered. */
export type BackSlot = ((handler: ContentBack | null) => void) | null;

/** The shell's slot for the content's Back handler. */
export const ShellBackContext = createContext<BackSlot>(null);

/** Keeps `handler` in the slot that `context` provides for as long as the caller is mounted. */
export function useBackSlot(context: Context<BackSlot>, handler: ContentBack): void {
  const register = useContext(context);
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  });
  useLayoutEffect(() => {
    if (!register) return;
    register(() => latest.current());
    return () => register(null);
  }, [register]);
}

/**
 * Lets the content of a tab take Back first, for a popup or menu that is open over it. The shell
 * owns the screen's single Back handler, so content cannot install one of its own.
 */
export const useContentBack = (handler: ContentBack): void =>
  useBackSlot(ShellBackContext, handler);
