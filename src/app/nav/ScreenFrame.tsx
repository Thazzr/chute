import { createContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { FocusGroup } from './FocusGroup';
import {
  NAV_KEYS,
  cancelFocusRestore,
  doesFocusableExist,
  getCurrentFocusKey,
  isInside,
  setFocus,
} from './init';
import { focusIsLent } from './lentFocus';

/** What a focusable element tells the screen it sits in. */
export interface FrameApi {
  onMounted(focusKey: string, autoFocus: boolean): void;
  onUnmounted(focusKey: string): void;
  /**
   * The element with this key has left, and may come back: it gets the focus when it does, unless
   * the viewer has acted by then.
   */
  awaitReturn(focusKey: string): void;
  /**
   * While the element the viewer came from has not appeared: `standIn` names the one that takes its
   * place because it is gone, or nothing when it is not known to be.
   */
  replaceReturn(standIn: (focusKey: string) => string | undefined): void;
  /**
   * The element with the focus leaves, and a neighbour gets it in a moment: until the returned
   * function is called, a plain element that appears leaves the focus to that neighbour.
   */
  awaitHeir(): () => void;
}

export const FrameContext = createContext<FrameApi | null>(null);

/**
 * Content that sets its own focus when it appears (a panel that opens on a remembered row): the
 * screen does not claim the focus for the first element of it, which would land before the
 * panel's own choice and fire the focus handlers of an element the viewer never moved to.
 */
export function SelfFocusing({ children }: { children: ReactNode }) {
  return <FrameContext.Provider value={null}>{children}</FrameContext.Provider>;
}

type Claim = { kind: 'plain' | 'strong'; key: string };

const NAV_KEY_CODES: readonly number[] = Object.values(NAV_KEYS);

/**
 * One screen of the stack. It decides who gets the focus when elements appear:
 * 1. the element the user came from (focus memory, `restoreKey`) always wins;
 * 2. an element marked `autoFocus` wins over a plain one, also when it appears later (a list
 *    that finished loading);
 * 3. otherwise the first element that appears takes the focus when nothing on the screen has it, and
 *    no neighbour is about to get it from the element that had it.
 */
export function ScreenFrame({
  entryId,
  restoreKey,
  blocked,
  children,
}: {
  entryId: number;
  restoreKey: string | null;
  /** A modal is open over the screen: the pointer must not reach it. */
  blocked: boolean;
  children: ReactNode;
}) {
  const frameKey = `screen:${entryId}`;
  const pending = useRef<string | null>(restoreKey);
  const claim = useRef<Claim | null>(null);
  const restored = useRef<string | null>(null);
  const heirAwaited = useRef(false);
  // The viewer pressed a navigation key or clicked since the screen appeared. The focus is not a
  // sign of it: a page may move the focus between its own buttons while it loads.
  const acted = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (NAV_KEY_CODES.includes(e.keyCode)) acted.current = true;
    };
    const onPointer = () => (acted.current = true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onPointer, true);
    window.addEventListener('wheel', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onPointer, true);
      window.removeEventListener('wheel', onPointer, true);
    };
  }, []);
  // A menu that closed just before this screen opened can leave a restore of the library planned on
  // a group that is gone now. Nothing else drops it while this screen has nothing to focus (the
  // player, loading): the library would hold the group's key and, when Back brings the group again,
  // enter it by itself, past the element the viewer came from.
  useEffect(() => cancelFocusRestore(), []);

  const api = useMemo<FrameApi>(() => {
    const frame: FrameApi = {
      onMounted(key, autoFocus) {
        if (pending.current === key) {
          pending.current = null;
          // The remembered element can mount long after the screen (its data was dropped from the
          // cache meanwhile). A viewer who has acted since the screen appeared keeps the focus
          // where it is, in a dialog too.
          if (acted.current) return;
          claim.current = { kind: 'strong', key };
          // After the commit's other elements are registered: the library gives the focus back to
          // an element that appears under the key it already holds, and the page that was left
          // may have focused a key the page under it registers too (a person in both crew rows).
          // That refocus would run after a restore queued now and win.
          void Promise.resolve().then(() => setFocus(key));
          // Remembered until this commit's effects are done (a microtask), not longer: React's
          // StrictMode (development) undoes the effects and runs them again within that flush, see
          // `onUnmounted`. A card that is really remounted later must not take the focus back.
          restored.current = key;
          void Promise.resolve().then(() => {
            if (restored.current === key) restored.current = null;
          });
          return;
        }
        if (autoFocus) {
          if (claim.current?.kind === 'strong') return;
          // Whoever has the focus on loan gives it back to its place, not to what appears meanwhile.
          if (focusIsLent()) return;
          // A late autofocus upgrades a plain claim only while the focus is not elsewhere on the
          // screen: once the viewer moved, or a dialog of the screen took the focus, it stays
          // there. Focus outside the screen (the menu that opened it) is no such choice.
          const current = getCurrentFocusKey();
          if (claim.current && current !== claim.current.key && isInside(current, frameKey)) return;
          if (pending.current) {
            if (doesFocusableExist(pending.current)) return;
            // The element the viewer came from may mount a moment later in this same commit
            // (it comes after this one in the tree). Claiming now would start a second focus
            // move that can finish after the restore and win, so decide once the commit is done.
            // The plain claim keeps the elements that mount after this one from taking the focus.
            claim.current = { kind: 'plain', key };
            void Promise.resolve().then(() => {
              // Another claim (the restored element) or an unmount has taken over meanwhile.
              if (claim.current?.kind !== 'plain' || claim.current.key !== key) return;
              if (pending.current && doesFocusableExist(pending.current)) return;
              claim.current = { kind: 'strong', key };
              void setFocus(key);
            });
            return;
          }
          claim.current = { kind: 'strong', key };
          void setFocus(key);
          return;
        }
        if (claim.current || heirAwaited.current) return;
        if (isInside(getCurrentFocusKey(), frameKey)) return;
        claim.current = { kind: 'plain', key };
        void setFocus(key);
      },
      onUnmounted(key) {
        // The element that was just restored is undone before the commit ends: its effects will
        // run again, and the second run must find the target as the first one did.
        if (restored.current === key) pending.current = key;
        if (claim.current?.key === key) claim.current = null;
      },
      awaitReturn(key) {
        pending.current = key;
        acted.current = false;
      },
      replaceReturn(standIn) {
        const key = pending.current === null ? undefined : standIn(pending.current);
        if (key === undefined) return;
        pending.current = key;
        // It has appeared already; from here on it is the element the viewer came from.
        frame.onMounted(key, false);
      },
      awaitHeir() {
        heirAwaited.current = true;
        return () => (heirAwaited.current = false);
      },
    };
    return frame;
  }, [frameKey]);

  return (
    <FocusGroup focusKey={frameKey} boundary className="screen-frame" data-blocked={blocked}>
      <FrameContext.Provider value={api}>{children}</FrameContext.Provider>
    </FocusGroup>
  );
}
