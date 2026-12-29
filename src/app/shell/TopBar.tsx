import { useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { useT } from '../../i18n';
import { ServerMark } from '../../features/branding/components';
import { initialOf } from '../../features/branding/branding';
import { useBranding } from '../../features/branding/queries';
import { getPlatform } from '../../platform';
import { FocusGroup, Focusable, useKeyFocusWithin } from '../nav';
import { BarClock } from './BarClock';
import {
  BAR_PLACE,
  useBarHeadRows,
  useBarHeld,
  useBarPointer,
  useContentAway,
  useReportBarHidden,
} from './ShellBar';
import {
  AVATAR_KEY,
  BAR_TABS,
  TAB_LABELS,
  barTabKey,
  entriesOf,
  isGroup,
  tabKey,
  type BarTab,
  type GroupId,
  type TabId,
} from './tabs';

/**
 * Server mark and name on the left, then the magnifier that opens the search and the tabs, and on
 * the right the time of day and the avatar of the selected profile. Left and Right walk the
 * magnifier, the tabs and the avatar; entering the bar from below lands on the selected tab, or on
 * the magnifier while the search is shown.
 *
 * A tab that stands for several places opens their menu instead of a page.
 *
 * The bar floats over the content and leaves while the content is `away` from its top. It stays,
 * or comes back, while a key has put the focus on it or one of its menus is open, and while the
 * pointer is on it and for a moment after; the pointer reaches a hidden bar through a strip along
 * the top edge. Neither the pointer's hover nor its focus moves the content (see nav/origin.ts), so
 * a hidden bar's hover focus does not keep it.
 *
 * Over content that is away from its top a surface lies behind the bar and the header under it. It
 * is an element beside the bar, not inside: what blurs its backdrop sees nothing of the page from
 * inside an element that fades (`will-change: opacity`).
 *
 * The pointer counts only while it moves: a cursor resting on the bar makes the browser fire
 * `mouseenter` whenever the layout under it changes, and a key press forgets the pointer, like in
 * nav/origin.ts. Otherwise a cursor left at the top would keep the bar shown against the keys.
 */
export function TopBar({
  missing,
  selected,
  initialTab,
  focusAvatar = false,
  profileName,
  openMenu,
  onTabPick,
  onGroup,
  onAvatar,
}: {
  /** The pages the server does not have. */
  missing: readonly TabId[];
  selected: TabId;
  /** The page whose tab (or the magnifier) takes the focus when the shell opens. */
  initialTab: TabId;
  /** The avatar, not a tab, takes the focus when the shell opens (coming back from Settings). */
  focusAvatar?: boolean;
  profileName: string;
  /** Which menu of the bar is open. */
  openMenu: GroupId | 'avatar' | null;
  /** OK or a click on a tab or the magnifier: its content shows; focus alone never does. */
  onTabPick: (tab: TabId) => void;
  /** The same on a tab with a menu, and where the tab begins. */
  onGroup: (group: GroupId, left: number) => void;
  onAvatar: () => void;
}) {
  const t = useT();
  const branding = useBranding();
  const [keyFocused, setKeyFocused] = useState(false);
  const focusWithin = useKeyFocusWithin(setKeyFocused);
  const away = useContentAway();
  const held = useBarHeld();
  const headRows = useBarHeadRows();
  const [glass] = useState(() => getPlatform().drawsGlass());
  const pointer = useBarPointer();
  const hidden = away && !keyFocused && !held && openMenu === null;
  useReportBarHidden(hidden);
  const place = (tab: BarTab) => {
    const focusKey = barTabKey(tab);
    const current = focusKey === tabKey(selected);
    return {
      focusKey,
      autoFocus: !focusAvatar && focusKey === tabKey(initialTab),
      'aria-current': current ? ('page' as const) : undefined,
      'data-selected': current,
    };
  };
  return (
    <>
      {away ? (
        <div
          className="bar-surface"
          data-testid="bar-surface"
          data-look={glass ? 'glass' : 'gradient'}
          data-head-rows={headRows}
          data-hidden={hidden}
          aria-hidden="true"
        />
      ) : null}
      <FocusGroup
        focusKey="shell-bar"
        enterable
        // Entering the bar from below lands on the selected tab, not on the last one that was focused.
        saveLastFocusedChild={false}
        className="topbar"
        preferredChildFocusKey={tabKey(selected)}
        data-testid="topbar"
        data-hidden={hidden}
        data-surface={away && !hidden}
        data-menu-open={openMenu !== null}
        onFocusWithin={focusWithin}
        {...BAR_PLACE}
        {...pointer}
      >
        <div className="topbar-brand">
          <ServerMark url={branding.markUrl} name={branding.serverName} />
          <span className="topbar-name" data-testid="server-name">
            {branding.serverName}
          </span>
        </div>
        <nav className="tabs" aria-label={t('shell.tabs')}>
          <Focusable
            className="bar-button"
            aria-label={t(TAB_LABELS.search)}
            onClick={() => onTabPick('search')}
            {...place('search')}
          >
            <span className="search-symbol" aria-hidden="true">
              <Search size={38} strokeWidth={2.25} />
            </span>
          </Focusable>
          {BAR_TABS.map((tab) => {
            if (!isGroup(tab)) {
              if (missing.includes(tab)) return null;
              return (
                <Focusable key={tab} className="tab" onClick={() => onTabPick(tab)} {...place(tab)}>
                  {t(TAB_LABELS[tab])}
                </Focusable>
              );
            }
            if (entriesOf(tab, missing).length === 0) return null;
            return (
              <Focusable
                key={tab}
                className="tab"
                aria-haspopup="menu"
                aria-expanded={openMenu === tab}
                onClick={(e) => onGroup(tab, e.currentTarget.getBoundingClientRect().left)}
                {...place(tab)}
              >
                <span className="tab-group">
                  {t(TAB_LABELS[tab])}
                  <ChevronDown size={24} aria-hidden="true" />
                </span>
              </Focusable>
            );
          })}
        </nav>
        <div className="topbar-end">
          <BarClock />
          <Focusable
            focusKey={AVATAR_KEY}
            autoFocus={focusAvatar}
            className="bar-button"
            aria-label={t('shell.avatar', { name: profileName })}
            aria-haspopup="menu"
            onClick={onAvatar}
          >
            <span className="avatar" aria-hidden="true" data-testid="avatar">
              {initialOf(profileName)}
            </span>
          </Focusable>
        </div>
      </FocusGroup>
      {hidden ? (
        <div
          className="topbar-reveal"
          data-testid="topbar-reveal"
          aria-hidden="true"
          {...BAR_PLACE}
          onMouseMove={pointer.onMouseMove}
        />
      ) : null}
    </>
  );
}
