import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type FocusEvent,
} from 'react';
import { focusFromPointer } from '../nav';

/**
 * Which parts of the active tab's content are away from their top. The floating top bar leaves
 * while any part is and comes back when all are at the top. It is a store of its own, not state of
 * the shell: a change must redraw the bar only, not the shell and the content under it.
 */
export class BarAwayStore {
  private readonly reporters = new Set<object>();
  private readonly listeners = new Set<() => void>();
  private away = false;
  private barHidden = false;
  private readonly holders = new Set<object>();

  /** A reporter says that its part is away (true) or back at the top (false). */
  report = (reporter: object, away: boolean): void => {
    if (away) this.reporters.add(reporter);
    else this.reporters.delete(reporter);
    const now = this.reporters.size > 0;
    if (now === this.away) return;
    this.away = now;
    this.listeners.forEach((listener) => listener());
  };

  /** The top bar says whether it is hidden right now, all of its own reasons included. */
  reportBarHidden = (hidden: boolean): void => {
    if (hidden === this.barHidden) return;
    this.barHidden = hidden;
    this.listeners.forEach((listener) => listener());
  };

  /** Content that belongs to the bar says that it needs the bar shown (a pointer or the focus on it). */
  hold = (holder: object, held: boolean): void => {
    const before = this.holders.size > 0;
    if (held) this.holders.add(holder);
    else this.holders.delete(holder);
    if (before === this.holders.size > 0) return;
    this.listeners.forEach((listener) => listener());
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  isAway = (): boolean => this.away;

  isBarHidden = (): boolean => this.barHidden;

  isHeld = (): boolean => this.holders.size > 0;
}

/**
 * The shell's store. Outside the shell (a screen with no top bar) it is a store that no bar listens
 * to, so a grid or a page that reports is harmless there.
 */
export const ShellBarContext = createContext(new BarAwayStore());

/**
 * Tells the shell that the content has left its top: scrolled down, lifted by a transform, or
 * moved into a mode that covers the part under the top bar. A part that goes away (unmounts) is
 * back at the top by definition.
 */
export function useBarAway(away: boolean): void {
  const store = useContext(ShellBarContext);
  const reporter = useRef({});
  useEffect(() => {
    const id = reporter.current;
    store.report(id, away);
    return () => store.report(id, false);
  }, [store, away]);
}

/** Whether the content is away from its top, for the top bar. */
export function useContentAway(): boolean {
  const store = useContext(ShellBarContext);
  return useSyncExternalStore(store.subscribe, store.isAway);
}

/**
 * Whether the top bar is hidden, for content that follows it. Unlike `useContentAway` this includes
 * the bar's own exceptions (a key focus on it, the pointer on it). Outside the shell nothing
 * reports, so it is false.
 */
export function useBarHidden(): boolean {
  const store = useContext(ShellBarContext);
  return useSyncExternalStore(store.subscribe, store.isBarHidden);
}

/** The top bar reports its hidden state to the shell's store; leaving it counts as shown. */
export function useReportBarHidden(hidden: boolean): void {
  const store = useContext(ShellBarContext);
  useEffect(() => {
    store.reportBarHidden(hidden);
    return () => store.reportBarHidden(false);
  }, [store, hidden]);
}

/** Whether content that belongs to the bar (the library header) has the pointer on it. */
export function useBarHeld(): boolean {
  const store = useContext(ShellBarContext);
  return useSyncExternalStore(store.subscribe, store.isHeld);
}

/**
 * For content that is shown and hidden together with the top bar (the library header): the bar
 * stays while the pointer moves over the content and while a key has put the focus on it, so the
 * pointer can travel from the bar to the content and the focus never sits on something hidden.
 * Like the bar itself the pointer counts only while it moves, and a key press forgets it. Spread
 * the result on the content.
 */
export function useBarHold(): {
  onMouseMove: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
} {
  const store = useContext(ShellBarContext);
  const pointer = useRef({});
  const focus = useRef({});
  useEffect(() => {
    const pointerHolder = pointer.current;
    const focusHolder = focus.current;
    const forgetPointer = () => store.hold(pointerHolder, false);
    window.addEventListener('keydown', forgetPointer, true);
    return () => {
      window.removeEventListener('keydown', forgetPointer, true);
      store.hold(pointerHolder, false);
      store.hold(focusHolder, false);
    };
  }, [store]);
  return {
    onMouseMove: () => store.hold(pointer.current, true),
    onMouseLeave: () => store.hold(pointer.current, false),
    // A focus the pointer caused (hover) does not count, like on the bar.
    onFocus: () => {
      if (!focusFromPointer()) store.hold(focus.current, true);
    },
    onBlur: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) store.hold(focus.current, false);
    },
  };
}
