import { useState } from 'react';
import { Search } from 'lucide-react';
import { useT } from '../../i18n';
import { ServerMark } from '../../features/branding/components';
import { initialOf } from '../../features/branding/branding';
import { useBranding } from '../../features/branding/queries';
import { useForYouOffered } from '../../features/forYou/queries';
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
import { AVATAR_KEY, TAB_IDS, TAB_LABELS, tabKey, type TabId } from './tabs';

/** The first engine that draws the glass; older ones get a gradient in its place. */
const GLASS_CHROME_MAJOR = 120;

/** Whether the surface behind the bar is glass on this engine. An unknown engine counts as old. */
function drawsGlass(): boolean {
  const major = getPlatform().readChromeMajor();
  return major !== null && major >= GLASS_CHROME_MAJOR;
}

/**
 * Server mark and name on the left, the tabs, and on the right the magnifier that opens the search,
 * the time of day and the avatar of the selected profile. Left and Right walk the tabs, the
 * magnifier and the avatar; entering the bar from below lands on the selected tab, or on the
 * magnifier while the search is shown.
 *
 * The bar floats over the content and leaves while the content is `away` from its top. It stays,
 * or comes back, while a key has put the focus on it, and while the pointer is on it and for a
 * moment after; the pointer reaches a hidden bar through a strip along the top edge. Neither the
 * pointer's hover nor its focus moves the content (see nav/origin.ts), so a hidden bar's hover
 * focus does not keep it.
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
  selected,
  initialTab,
  focusAvatar = false,
  profileName,
  onTabPick,
  onAvatar,
}: {
  selected: TabId;
  /** The tab (or the magnifier) that takes the focus when the shell opens. */
  initialTab: TabId;
  /** The avatar, not a tab, takes the focus when the shell opens (coming back from Settings). */
  focusAvatar?: boolean;
  profileName: string;
  /** OK or a click on a tab or the magnifier: its content shows; focus alone never does. */
  onTabPick: (tab: TabId) => void;
  onAvatar: () => void;
}) {
  const t = useT();
  const branding = useBranding();
  const forYouOffered = useForYouOffered();
  const [keyFocused, setKeyFocused] = useState(false);
  const focusWithin = useKeyFocusWithin(setKeyFocused);
  const away = useContentAway();
  const held = useBarHeld();
  const headRows = useBarHeadRows();
  const [glass] = useState(drawsGlass);
  const pointer = useBarPointer();
  const hidden = away && !keyFocused && !held;
  useReportBarHidden(hidden);
  const opens = (tab: TabId) => ({
    focusKey: tabKey(tab),
    autoFocus: !focusAvatar && tab === initialTab,
    'aria-current': tab === selected ? ('page' as const) : undefined,
    'data-selected': tab === selected,
    onClick: () => onTabPick(tab),
  });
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
          {TAB_IDS.filter((tab) => tab !== 'forYou' || forYouOffered).map((tab) => (
            <Focusable key={tab} className="tab" {...opens(tab)}>
              {t(TAB_LABELS[tab])}
            </Focusable>
          ))}
        </nav>
        <div className="topbar-end">
          <Focusable className="bar-button" aria-label={t(TAB_LABELS.search)} {...opens('search')}>
            <span className="search-symbol" aria-hidden="true">
              <Search size={30} strokeWidth={2.25} />
            </span>
          </Focusable>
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
