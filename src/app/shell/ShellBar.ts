import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type FocusEvent,
} from 'react';
import { focusFromPointer, isWheelPress } from '../nav';

/** How long the top bar stays once the pointer has left it, so that one pixel too far is no loss. */
export const BAR_LINGER_MS = 800;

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
  /** Where the pointer last moved, the bar or content that belongs to it; null once it is forgotten. */
  private pointerAt: object | null = null;
  /** The grace period while it runs. */
  private linger: ReturnType<typeof setTimeout> | undefined;
  private headRows = 0;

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

  /** Content that belongs to the bar says that it needs the bar shown (the focus on it). */
  hold = (holder: object, held: boolean): void => {
    this.changeHold(() => {
      if (held) this.holders.add(holder);
      else this.holders.delete(holder);
    });
  };

  /** The pointer moves over `place`: the bar, or content that belongs to it. */
  pointerOver = (place: object): void => {
    this.stopLinger();
    this.changeHold(() => {
      this.pointerAt = place;
    });
  };

  /**
   * The pointer has left the place it was over; the bar still counts it for the grace period. A
   * hidden bar takes no pointer, so the browser also reports a leave after a key press or the wheel
   * has hidden it: there is nothing left to wait for then.
   */
  pointerLeft = (): void => {
    if (this.pointerAt === null) return;
    this.stopLinger();
    this.linger = setTimeout(this.forgetPointer, BAR_LINGER_MS);
  };

  /**
   * The pointer moves over something that is no place of the bar. A quick pointer can be off the
   * bar before the browser has seen it there, and then no leave is ever reported: this is the leave.
   */
  pointerElsewhere = (): void => {
    if (this.linger === undefined) this.pointerLeft();
  };

  /** The pointer counts no longer, without a grace period. */
  forgetPointer = (): void => {
    this.stopLinger();
    this.changeHold(() => {
      this.pointerAt = null;
    });
  };

  /** `place` has unmounted. A pointer that has moved on to another place still counts. */
  placeGone = (place: object): void => {
    if (this.pointerAt === place) this.forgetPointer();
  };

  /** How many rows the header under the bar has; 0 while the content has no header. */
  reportHeadRows = (rows: number): void => {
    this.headRows = rows;
    this.listeners.forEach((listener) => listener());
  };

  private stopLinger(): void {
    clearTimeout(this.linger);
    this.linger = undefined;
  }

  private changeHold(change: () => void): void {
    const before = this.isHeld();
    change();
    if (before === this.isHeld()) return;
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  isAway = (): boolean => this.away;

  isBarHidden = (): boolean => this.barHidden;

  getHeadRows = (): number => this.headRows;

  isHeld = (): boolean => this.pointerAt !== null || this.holders.size > 0;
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

/**
 * Whether something holds the bar: the pointer on it or on content that belongs to it (the library
 * header), the grace period after the pointer has left, or a key focus on that content.
 */
export function useBarHeld(): boolean {
  const store = useContext(ShellBarContext);
  return useSyncExternalStore(store.subscribe, store.isHeld);
}

/** How many rows the header under the bar has, for the surface behind both. */
export function useBarHeadRows(): number {
  const store = useContext(ShellBarContext);
  return useSyncExternalStore(store.subscribe, store.getHeadRows);
}

/** Marks what counts as the bar for the pointer: the bar, its strip and the header under it. */
export const BAR_PLACE = { 'data-bar-place': true } as const;

/**
 * The top bar's part of the pointer: spread `onMouseMove` and `onMouseLeave` on the bar. A movement
 * outside every `BAR_PLACE` is a leave, should the browser not have reported one. A key press and a
 * wheel turned down forget the pointer at once, wherever it was. A press the wheel makes is
 * no key press here: turned up, the wheel leaves the bar as it is.
 */
export function useBarPointer(): { onMouseMove: () => void; onMouseLeave: () => void } {
  const store = useContext(ShellBarContext);
  const place = useRef({});
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isWheelPress(event)) store.forgetPointer();
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY > 0) store.forgetPointer();
    };
    const onMove = ({ target }: MouseEvent) => {
      if (target instanceof Element && target.closest('[data-bar-place]')) return;
      store.pointerElsewhere();
    };
    window.addEventListener('mousemove', onMove);
    // Capture phase, like the origin tracking: the key press that moves the focus must already see "keys".
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onWheel);
      store.forgetPointer();
    };
  }, [store]);
  return {
    onMouseMove: () => store.pointerOver(place.current),
    onMouseLeave: store.pointerLeft,
  };
}

/**
 * For content that is shown and hidden together with the top bar (the library header): the bar
 * stays while the pointer moves over the content and while a key has put the focus on it, so the
 * pointer can travel from the bar to the content and the focus never sits on something hidden.
 * The pointer counts as it does on the bar itself (see useBarPointer). `rows` is how many rows of
 * controls the content has: the surface behind the bar reaches down behind them. Spread the result
 * on the content.
 */
export function useBarHold(rows: 1 | 2): {
  'data-bar-place': true;
  onMouseMove: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
} {
  const store = useContext(ShellBarContext);
  const place = useRef({});
  const focus = useRef({});
  useEffect(() => {
    store.reportHeadRows(rows);
    return () => store.reportHeadRows(0);
  }, [store, rows]);
  useEffect(() => {
    const pointerPlace = place.current;
    const focusHolder = focus.current;
    return () => {
      store.placeGone(pointerPlace);
      store.hold(focusHolder, false);
    };
  }, [store]);
  return {
    ...BAR_PLACE,
    onMouseMove: () => store.pointerOver(place.current),
    onMouseLeave: store.pointerLeft,
    // A focus the pointer caused (hover) does not count, like on the bar.
    onFocus: () => {
      if (!focusFromPointer()) store.hold(focus.current, true);
    },
    onBlur: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) store.hold(focus.current, false);
    },
  };
}
