import {
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  FocusGroup,
  FocusTrackerContext,
  doesFocusableExist,
  getCurrentFocusKey,
  moveFocusTo,
  setFocus,
  type ArrowHandler,
} from '../../app/nav';
import { useContentBack, type ContentBack } from '../../app/shell/ShellBack';
import { useBarHidden, useBarHold } from '../../app/shell/ShellBar';
import { AVATAR_KEY, isTabKey } from '../../app/shell/tabs';
import {
  FILTER_PILL_KEY,
  SORT_PILL_KEY,
  type BrowseOverlay,
  type BrowseTools,
} from './BrowseFrame';
import { OverlayBackContext } from './OverlayBack';
import { DIALOG_KEY_PREFIX } from './PanelList';
import { PillRow } from './PillRow';
import { SHUFFLE_KEY } from './ShuffleButton';
import { createToolsSlot, type ToolsSlot } from './toolsSlot';

const VIEW_KEY_PREFIX = 'lib-view:';
/** The focus key of a view's segment in the switch. */
const viewPillKey = (view: string) => `${VIEW_KEY_PREFIX}${view}`;

/** A view's tools, at the right end of the header row. */
export function ToolsOutlet({ slot }: { slot: ToolsSlot }) {
  const tools = useSyncExternalStore(slot.subscribe, slot.get);
  return <div className="library-tools">{tools}</div>;
}

/**
 * A tab with several views: a header with the views as a switch (and the shown view's tools at its
 * right end), and the view below it.
 *
 * Back leaves the content step by step: from a view to its pill, to the row above when there is
 * one, to the tab bar (the shell's rule, answered through `useContentBack`).
 */
export function ViewsFrame<V extends string>({
  testId,
  kind,
  label,
  views,
  view,
  onView,
  above,
  action,
  children,
}: {
  testId: string;
  /** Which of the tabs that share this screen it is. */
  kind?: string;
  /** The switch's accessible name. */
  label: string;
  views: readonly { id: V; label: string }[];
  view: V;
  onView: (view: V) => void;
  /** A row of pills above the switch, the prefix of its focus keys and the key of its selected pill. */
  above?: { row: ReactNode; keyPrefix: string; selectedKey: string };
  /** A button that belongs to every view (its focus key is `SHUFFLE_KEY`), after the view's tools. */
  action?: ReactNode;
  children: (tools: BrowseTools) => ReactNode;
}) {
  const outerTracker = useContext(FocusTrackerContext);
  const [overlay, setOverlay] = useState<BrowseOverlay>(null);
  // The view hands its tools to the views row of the header.
  const [toolsSlot] = useState(createToolsSlot);
  // The header leaves and returns with the top bar, whatever view has moved the content up.
  const barHidden = useBarHidden();
  const barHold = useBarHold(above ? 2 : 1);
  const viewKey = viewPillKey(view);
  const latest = useRef({ above, viewKey, overlay });
  useLayoutEffect(() => {
    latest.current = { above, viewKey, overlay };
  });

  // Every focusable below reports here; the keys of a list or panel are the screen's own and go
  // no further than the shell. The header is always entered from the top bar on the selected
  // segment, so it reports that one whichever of its elements had the focus.
  const track = useCallback(
    (focusKey: string) => {
      if (focusKey.startsWith(DIALOG_KEY_PREFIX)) return;
      const now = latest.current;
      let reported = focusKey;
      if (now.above && focusKey.startsWith(now.above.keyPrefix)) {
        reported = now.above.selectedKey;
      } else if (
        focusKey.startsWith(VIEW_KEY_PREFIX) ||
        focusKey === SORT_PILL_KEY ||
        focusKey === FILTER_PILL_KEY ||
        focusKey === SHUFFLE_KEY
      ) {
        reported = now.viewKey;
      }
      outerTracker?.(reported);
    },
    [outerTracker],
  );
  // Along the row the button beside gets the focus, not the tool or segment that was last used.
  const lastViewKey = viewPillKey(views[views.length - 1]!.id);
  const headArrow: ArrowHandler = (direction, fromKey) => {
    const beside =
      direction === 'right' && fromKey === lastViewKey
        ? [SORT_PILL_KEY]
        : direction === 'left' && fromKey === SHUFFLE_KEY
          ? [FILTER_PILL_KEY, lastViewKey]
          : [];
    const target = beside.find(doesFocusableExist);
    return target !== undefined && moveFocusTo(target);
  };

  // --- Back --------------------------------------------------------------------------------------
  const overlayBack = useRef<ContentBack | null>(null);
  const registerOverlayBack = useCallback((handler: ContentBack | null) => {
    overlayBack.current = handler;
  }, []);
  useContentBack(() => {
    const now = latest.current;
    if (now.overlay) {
      if (!overlayBack.current?.()) setOverlay(null);
      return true;
    }
    const focused = getCurrentFocusKey();
    // Nothing of ours has the focus (the tab bar, the avatar): the shell decides.
    if (!focused || isTabKey(focused) || focused === AVATAR_KEY) return false;
    if (now.above && focused.startsWith(now.above.keyPrefix)) return false;
    if (focused.startsWith(VIEW_KEY_PREFIX)) {
      if (!now.above) return false;
      void setFocus(now.above.selectedKey);
      return true;
    }
    void setFocus(now.viewKey);
    return true;
  });

  return (
    <FocusTrackerContext.Provider value={track}>
      <OverlayBackContext.Provider value={registerOverlayBack}>
        <section
          className="library"
          data-testid={testId}
          data-kind={kind}
          // The pills the hero bleeds under: one row, or two with the row above.
          data-pill-rows={above ? 2 : 1}
        >
          <div className="library-head" data-away={barHidden} {...barHold}>
            {above?.row}
            <FocusGroup
              focusKey="library-head"
              enterable
              saveLastFocusedChild={false}
              onArrow={headArrow}
              className="library-head-row"
              data-testid="library-head-row"
            >
              <PillRow
                focusKey="library-views"
                keyPrefix={VIEW_KEY_PREFIX}
                label={label}
                items={views}
                selected={view}
                onPick={(id) => onView(id as V)}
                className="lib-switch"
                testId="view-pills"
              />
              <ToolsOutlet slot={toolsSlot} />
              {action}
            </FocusGroup>
          </div>
          <div className="library-body">
            {children({ toolsSlot, overlay, onOverlay: setOverlay })}
          </div>
        </section>
      </OverlayBackContext.Provider>
    </FocusTrackerContext.Provider>
  );
}
