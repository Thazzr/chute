// What a notification says and where it leads, as pure functions.
import { Bell, Film, Tv, type LucideIcon } from 'lucide-react';
import type { Language, MessageKey, Translate } from '../../i18n';
import type { DateFormat } from '../../i18n/dates';
import type { DetailTarget } from '../detail/detailMemory';
import { episodeCode } from '../detail/info';
import type { RequestTarget } from '../requests/queries';
import { dayText } from '../requests/requestFacts';
import { daysAgo } from './inbox';
import type { Notification } from './queries';

/** What the server adds for one type: keys and values are its own affair, so nothing is taken for granted. */
function flag(item: Notification, key: string): unknown {
  return (item.reason_flags as Notification['reason_flags'] | null)?.[key];
}
function textFlag(item: Notification, key: string): string | undefined {
  const value = flag(item, key);
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function mediaType(item: Notification): 'movie' | 'series' | undefined {
  const type = flag(item, 'media_type');
  return type === 'movie' || type === 'series' ? type : undefined;
}

function codeOf(season: unknown, episode: unknown, t: Translate): string | undefined {
  if (typeof season !== 'number' || typeof episode !== 'number') return undefined;
  return episodeCode({ season_number: season, episode_number: episode }, t);
}
const ownCode = (item: Notification, t: Translate) =>
  codeOf(item.season_number, item.episode_number, t);

/** The name of the title it is about, where it has one. */
const nameOf = (item: Notification) => item.series_title?.trim() || textFlag(item, 'title');

const OF_REQUEST = ['request.approved', 'request.declined'];

/**
 * TMDB's path of the poster of a request that was decided on: the library need not have the title. An
 * item's own `poster_path` is none, but a key of the server's storage.
 */
export function tmdbPosterPath(item: Notification): string | undefined {
  const path = OF_REQUEST.includes(item.type) ? textFlag(item, 'poster_path') : undefined;
  return path?.startsWith('/') ? path : undefined;
}

/** What stands in for a missing poster. */
export function iconOf(item: Notification): LucideIcon {
  if (!nameOf(item)) return Bell;
  if (item.type === 'episode.available') return Tv;
  return { movie: Film, series: Tv, none: Bell }[mediaType(item) ?? 'none'];
}

/** A row's title, and the line under it that says what happened. */
export function wordingOf(item: Notification, t: Translate): { title: string; line: string } {
  const say = (
    title: string | undefined,
    instead: MessageKey,
    ...line: (string | undefined)[]
  ) => ({
    title: title ?? t(instead),
    line: line.filter(Boolean).join(' · '),
  });
  const name = nameOf(item);
  const kind = mediaType(item) ?? 'title';
  const reason = textFlag(item, 'reason');
  switch (item.type) {
    case 'episode.available': {
      const episode = [ownCode(item, t), item.episode_title?.trim()].filter(Boolean).join(' — ');
      return say(name, 'notifications.episode', episode || t('notifications.episode.line'));
    }
    case 'request.fulfilled': {
      const whose = flag(item, 'follower') === true ? 'followed' : 'requested';
      return say(name, 'notifications.fulfilled', t(`notifications.${whose}.${kind}`));
    }
    case 'watchlist.available':
      return say(name, 'notifications.watchlist', t(`notifications.watchlist.${kind}`));
    case 'request.approved':
    case 'request.declined':
      return say(
        name,
        'notifications.request',
        t(`notifications.${item.type}`),
        reason && t('requests.reason', { reason }),
      );
    case 'issue.resolved':
    case 'issue.dismissed':
    case 'issue.reply': {
      const code = codeOf(flag(item, 'season_number'), flag(item, 'episode_number'), t);
      return say(
        name && [name, code].filter(Boolean).join(' · '),
        'notifications.issue',
        t(`notifications.${item.type}`),
        textFlag(item, 'note'),
      );
    }
    case 'webhook.auto_disabled':
    case 'plugin_destination.auto_disabled':
      return say(undefined, `notifications.${item.type}`, t('notifications.fixInWebApp'));
    default:
      return say(name, 'notifications.other', t('notifications.other.line'));
  }
}

/** "S05E02 – S05E04 · latest: “Title”" of the episodes of one series; without numbers how many there are. */
export function episodesText(items: readonly Notification[], t: Translate): string {
  const place = ({ season_number: season = 0, episode_number: episode = 0 }: Notification) =>
    season * 100_000 + episode;
  const inOrder = [...items].sort((a, b) => place(a) - place(b));
  const [first, last] = [inOrder[0]!, inOrder[inOrder.length - 1]!];
  const codes = inOrder.map((item) => ownCode(item, t));
  if (codes.includes(undefined)) return t('notifications.episodes', { count: items.length });
  const title = last.episode_title?.trim();
  return [
    place(first) === place(last) ? codes[0] : `${codes[0]} – ${codes[codes.length - 1]}`,
    title && t('notifications.latest', { title }),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The page a notification leads to, if any. Not every profile has a page to request a title from. */
export function targetOf(
  item: Notification,
  mayRequest: boolean,
): { detail: DetailTarget } | { request: RequestTarget } | null {
  const itemId = item.episode_id ?? item.series_id;
  if (itemId) return { detail: { itemId } };
  if (!mayRequest || !OF_REQUEST.includes(item.type)) return null;
  const type = mediaType(item);
  const tmdbId = flag(item, 'tmdb_id');
  if (!type || typeof tmdbId !== 'number' || !Number.isInteger(tmdbId) || tmdbId <= 0) return null;
  return { request: { mediaType: type, tmdbId } };
}

const MINUTE_MS = 60_000;

/** "5 min. ago", "2 days ago", and the date from a week on. */
export function agoText(
  iso: string,
  now: number,
  { t, lang, format }: { t: Translate; lang: Language; format: DateFormat },
): string {
  const days = daysAgo(iso, now);
  if (days === Infinity) return '';
  if (days > 6) return dayText(iso, now, lang, format);
  const minutes = Math.floor((now - Date.parse(iso)) / MINUTE_MS);
  if (minutes < 1) return t('notifications.justNow');
  const ago = new Intl.RelativeTimeFormat(lang, { style: 'short' });
  if (minutes < 60) return ago.format(-minutes, 'minute');
  if (minutes < 24 * 60) return ago.format(-Math.floor(minutes / 60), 'hour');
  return ago.format(-days, 'day');
}
/** How many are unread, short enough for a badge. */
export const countText = (count: number): string => (count > 99 ? '99+' : String(count));
