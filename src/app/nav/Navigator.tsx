import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getPlatform } from '../../platform';
import { FailureBoundary } from '../failure/FailureBoundary';
import { FailedScreen } from '../failure/messages';
import { ExitDialog } from './ExitDialog';
import { ScreenFrame } from './ScreenFrame';
import { isInside, isTextField } from './init';
import { focusUnderOverlays } from './returnFocus';

/** Stack operations a screen can call. `S` describes one screen (its name and parameters). */
export interface NavApi<S> {
  /** Opens a screen over the current one; Back returns to the current one. */
  push(screen: S): void;
  /** Closes the current screen (does nothing on the root entry). */
  pop(): void;
  /**
   * Closes whatever covers the topmost screen that `isIt` names, however much that is. With a
   * `focusKey` that screen restores this in place of what was focused when it was left.
   */
  backTo(isIt: (screen: S) => boolean, focusKey?: string): void;
  /**
   * Swaps the current screen for another one. `restoreBelow` is asked about the screen under it
   * (nothing under the root entry): a focus key it returns is what that screen restores when
   * Back reaches it, in place of what was focused when it was left; null keeps that.
   */
  replace(screen: S, restoreBelow?: (below: S) => string | null): void;
  /** Drops the whole stack and closes the exit popup; the screen becomes the root entry. */
  reset(screen: S): void;
  /** Opens the exit popup; for a screen that handles Back itself and still is the entry page. */
  askExit(): void;
  /** Number of entries; 1 means the current screen is the root. */
  readonly depth: number;
  readonly current: S;
  /** All entries, the root first. Only the last one is mounted. */
  readonly screens: readonly S[];
}

interface Entry<S> {
  id: number;
  screen: S;
  /**
   * The focus key that was focused when another screen was pushed over this one; when a menu or a
   * dialog opened that screen, the key of the element that had opened the menu.
   */
  lastFocus: string | null;
}

const NavApiContext = createContext<NavApi<never> | null>(null);

interface NavInternals {
  /** Puts a handler on top of the stack of Back handlers; the returned function takes it off again. */
  addBackHandler(handler: () => void): () => void;
}
const NavInternalsContext = createContext<NavInternals | null>(null);

export function useNavigator<S>(): NavApi<S> {
  const api = useContext(NavApiContext);
  if (!api) throw new Error('useNavigator needs a Navigator');
  return api as unknown as NavApi<S>;
}

/**
 * Takes over Back while the calling screen (or a dialog over it) is shown: a PIN prompt that
 * returns to the profile list, a player that stops first. The newest handler wins, so a dialog
 * closes before the screen under it reacts, and the screen's handler is back once the dialog is
 * gone. Without a handler Back pops the stack, or asks to exit on the root entry. Does nothing
 * outside a Navigator.
 */
export function useBackHandler(handler: (() => void) | undefined): void {
  const internals = useContext(NavInternalsContext);
  const latest = useRef(handler);
  // Layout effects, so that Back changes in the same step as the picture: a plain effect may run
  // after the paint, and a key in between would still go to the dialog that has just closed.
  useLayoutEffect(() => {
    latest.current = handler;
  });
  const active = handler !== undefined;
  useLayoutEffect(() => {
    if (!internals || !active) return;
    return internals.addBackHandler(() => latest.current?.());
  }, [internals, active]);
}

/** Renders the top screen in a component of its own, so `renderScreen` runs outside this one's render. */
function ScreenHost<S>({
  screen,
  api,
  render,
}: {
  screen: S;
  api: NavApi<S>;
  render: NavigatorProps<S>['renderScreen'];
}) {
  return render(screen, api);
}

export interface NavigatorProps<S> {
  initial: S;
  /** Called on every render with the top screen; keep screen state out of the stack entries. */
  renderScreen: (screen: S, api: NavApi<S>) => ReactNode;
  /** Rendered next to the screens, inside the navigator's contexts (watchers, overlays). */
  children?: ReactNode;
}

/**
 * The screen stack. Only the top screen is mounted; when a screen is left through `push`, the
 * focused element's key is stored with it, and when it becomes the top again that element gets
 * the focus back: Back lands on the card you came from, or on the button whose menu you left by. A
 * screen that throws while drawing takes down only itself: a message with a way on stands in its
 * place.
 */
export function Navigator<S>({ initial, renderScreen, children }: NavigatorProps<S>) {
  const nextId = useRef(1);
  const [stack, setStack] = useState<Entry<S>[]>(() => [
    { id: 0, screen: initial, lastFocus: null },
  ]);
  const stackRef = useRef(stack);
  const [exitOpen, setExitOpen] = useState(false);
  const exitOpenRef = useRef(false);
  const backHandlers = useRef<(() => void)[]>([]);

  const commit = useCallback((next: Entry<S>[]) => {
    stackRef.current = next;
    setStack(next);
  }, []);

  const push = useCallback(
    (screen: S) => {
      const current = stackRef.current;
      const top = current[current.length - 1]!;
      const focused = focusUnderOverlays();
      const lastFocus = isInside(focused, `screen:${top.id}`) ? focused : null;
      commit([
        ...current.slice(0, -1),
        { ...top, lastFocus },
        { id: nextId.current++, screen, lastFocus: null },
      ]);
    },
    [commit],
  );
  const pop = useCallback(() => {
    const current = stackRef.current;
    if (current.length > 1) commit(current.slice(0, -1));
  }, [commit]);
  const backTo = useCallback(
    (isIt: (screen: S) => boolean, focusKey?: string) => {
      const current = stackRef.current;
      const at = current.findLastIndex(({ screen }) => isIt(screen));
      const target = current[at];
      if (!target) return;
      commit([...current.slice(0, at), { ...target, lastFocus: focusKey ?? target.lastFocus }]);
    },
    [commit],
  );
  const replace = useCallback(
    (screen: S, restoreBelow?: (below: S) => string | null) => {
      const kept = stackRef.current.slice(0, -1);
      const below = kept[kept.length - 1];
      const lastFocus = below ? (restoreBelow?.(below.screen) ?? null) : null;
      if (below && lastFocus !== null) kept[kept.length - 1] = { ...below, lastFocus };
      commit([...kept, { id: nextId.current++, screen, lastFocus: null }]);
    },
    [commit],
  );
  const setExit = useCallback((open: boolean) => {
    exitOpenRef.current = open;
    setExitOpen(open);
  }, []);

  const reset = useCallback(
    (screen: S) => {
      // The exit popup asked over the page that is gone.
      setExit(false);
      commit([{ id: nextId.current++, screen, lastFocus: null }]);
    },
    [commit, setExit],
  );

  const top = stack[stack.length - 1]!;
  /** Mounts the top screen anew: as an entry of a new id, it gets the focus as on any visit. */
  const redraw = () => commit([...stackRef.current.slice(0, -1), { ...top, id: nextId.current++ }]);
  const api = useMemo<NavApi<S>>(
    () => ({
      push,
      pop,
      backTo,
      replace,
      reset,
      askExit: () => setExit(true),
      depth: stack.length,
      current: top.screen,
      screens: stack.map(({ screen }) => screen),
    }),
    [push, pop, backTo, replace, reset, setExit, stack, top.screen],
  );
  const internals = useMemo<NavInternals>(
    () => ({
      addBackHandler: (handler) => {
        backHandlers.current.push(handler);
        return () => {
          backHandlers.current = backHandlers.current.filter((entry) => entry !== handler);
        };
      },
    }),
    [],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (getPlatform().mapKey(e) !== 'back') return;
      // Backspace edits text in a field; every other Back key leaves the screen.
      if (e.keyCode === 8 && isTextField(e.target)) return;
      e.preventDefault();
      const handler = backHandlers.current[backHandlers.current.length - 1];
      if (exitOpenRef.current) setExit(false);
      else if (handler) handler();
      else if (stackRef.current.length > 1) pop();
      else setExit(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pop, setExit]);

  return (
    <NavApiContext.Provider value={api as unknown as NavApi<never>}>
      <NavInternalsContext.Provider value={internals}>
        <FailureBoundary
          key={top.id}
          fallback={
            <ScreenFrame entryId={top.id} restoreKey={null} blocked={exitOpen}>
              <FailedScreen onRetry={redraw} onBack={stack.length > 1 ? pop : undefined} />
            </ScreenFrame>
          }
        >
          <ScreenFrame entryId={top.id} restoreKey={top.lastFocus} blocked={exitOpen}>
            <ScreenHost screen={top.screen} api={api} render={renderScreen} />
          </ScreenFrame>
        </FailureBoundary>
        {children}
        {exitOpen ? <ExitDialog onClose={() => setExit(false)} /> : null}
      </NavInternalsContext.Provider>
    </NavApiContext.Provider>
  );
}
