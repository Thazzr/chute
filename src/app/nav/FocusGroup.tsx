import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { FocusContext, useFocusable } from '@noriginmedia/norigin-spatial-navigation';
import { admitArrowStep } from './arrowPace';
import { ArrowContext, type ArrowHandler } from './arrows';
import { markGroup } from './groups';
import { getCurrentFocusKey } from './init';

export interface FocusGroupProps extends HTMLAttributes<HTMLDivElement> {
  focusKey: string;
  /**
   * Arrow keys can move the focus into this group from a sibling group (the shell's bar and
   * content). Off for screens and dialogs, which are entered by their own code.
   */
  enterable?: boolean;
  /** Called when the group itself holds the focus, which happens only while it has no focusable child. */
  onFocusSelf?: () => void;
  /** Called with true when the focus moves onto an element inside the group, with false when it leaves. */
  onFocusWithin?: (within: boolean) => void;
  /**
   * Arrow keys cannot leave the group (screens, dialogs): the spatial search stays inside, and no
   * press is handed to the groups above, wherever the group is rendered. React context passes
   * through a portal too, so a dialog opened from a settings row sits below that row's handlers.
   *
   * What opens over a screen and keeps the focus while it is shown also says so in the DOM, on its
   * root element, and the reachability audit (e2e/audit.ts) fails on an arrow key that leaves it: a
   * modal dialog with `aria-modal="true"`, any other overlay with `data-focus-trap`. Those are the
   * menus: `aria-modal` is not valid on `role="menu"`, and the player's menus are dialogs that are
   * not modal (Left and Right close them and go on to the next button), and the notice with a
   * button (src/app/notice), which every arrow key closes.
   */
  boundary?: boolean;
  /** Focus another child when the focused one disappears; off for dialogs that restore it themselves. */
  autoRestoreFocus?: boolean;
  /** Entering the group (arrow keys, setFocus) lands on the element last focused inside it. */
  saveLastFocusedChild?: boolean;
  /** Where entering the group lands when nothing was focused inside it yet. */
  preferredChildFocusKey?: string;
  /**
   * Decides the arrow presses of everything inside the group (see ArrowHandler); presses it
   * declines go to the group above, then to the library's spatial search. A `boundary` ends that
   * chain: what its own handler declines goes straight to the search, which stays inside.
   */
  onArrow?: ArrowHandler;
  children: ReactNode;
}

/** A container of focusable elements; arrow keys move within it before they leave it. */
export function FocusGroup({
  focusKey,
  enterable = false,
  onFocusSelf,
  onFocusWithin,
  boundary = false,
  autoRestoreFocus = true,
  saveLastFocusedChild,
  preferredChildFocusKey,
  onArrow,
  children,
  ...rest
}: FocusGroupProps) {
  const above = useContext(ArrowContext);
  const parentArrow = boundary ? null : above;
  const handler = useRef(onArrow);
  const within = useRef(onFocusWithin);
  useLayoutEffect(() => {
    handler.current = onArrow;
    within.current = onFocusWithin;
  });
  const hasHandler = onArrow !== undefined;
  const arrow = useMemo<ArrowHandler | null>(
    () =>
      hasHandler
        ? (direction, fromKey) =>
            handler.current?.(direction, fromKey) === true ||
            parentArrow?.(direction, fromKey) === true
        : parentArrow,
    [hasHandler, parentArrow],
  );
  const {
    ref,
    focusKey: key,
    hasFocusedChild,
  } = useFocusable<unknown, HTMLDivElement>({
    focusKey,
    focusable: enterable,
    // Only asked while the group itself holds the focus (no focusable child): the same pace rule.
    onArrowPress: admitArrowStep,
    // The service also reports focus that moved to a child; only the group itself counts here.
    onFocus: onFocusSelf
      ? () => {
          if (getCurrentFocusKey() === focusKey) onFocusSelf();
        }
      : undefined,
    // Tracking makes the group render when the focus enters or leaves it: only for those that ask.
    trackChildren: onFocusWithin !== undefined,
    isFocusBoundary: boundary,
    autoRestoreFocus,
    saveLastFocusedChild,
    preferredChildFocusKey,
  });
  useEffect(() => markGroup(ref.current!, focusKey), [ref, focusKey]);
  useEffect(() => {
    within.current?.(hasFocusedChild);
  }, [hasFocusedChild]);
  return (
    <FocusContext.Provider value={key}>
      <ArrowContext.Provider value={arrow}>
        <div ref={ref} {...rest}>
          {children}
        </div>
      </ArrowContext.Provider>
    </FocusContext.Provider>
  );
}
