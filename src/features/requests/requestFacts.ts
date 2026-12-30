// What the list of the account's own requests says of them, as pure functions.
import type { components } from '../../api/generated/schema';
import type { Language, MessageKey } from '../../i18n';
import { formatCalendarDate, type DateFormat } from '../../i18n/dates';
import type { Params } from '../../i18n/translate';
import { episodeCountText, runtimeChip } from '../detail/info';
import { today } from '../person/info';
import type { MyRequest } from './queries';
import { seasonRanges } from './seasonChoice';

type Translate = (key: MessageKey, params?: Params) => string;
type Download = components['schemas']['RequestDownload'];

export interface RequestGroup {
  title: MessageKey;
  requests: MyRequest[];
}

const ON_THE_WAY: MessageKey = 'requests.group.onTheWay';
/** The groups in their order; a state that is not named here is on the way. */
const GROUPS: readonly { title: MessageKey; states: readonly string[] }[] = [
  { title: 'requests.group.attention', states: ['declined', 'failed'] },
  { title: ON_THE_WAY, states: [] },
  { title: 'requests.group.inLibrary', states: ['available'] },
  { title: 'requests.group.withdrawn', states: ['cancelled'] },
];
const groupOf = ({ state }: MyRequest): MessageKey =>
  GROUPS.find(({ states }) => states.includes(state))?.title ?? ON_THE_WAY;

/** The requests by what happens next, each group in the server's order and none of them empty. */
export const groupRequests = (requests: readonly MyRequest[]): RequestGroup[] =>
  GROUPS.map(({ title }) => ({
    title,
    requests: requests.filter((request) => groupOf(request) === title),
  })).filter((group) => group.requests.length > 0);

/** "Season 2", "Seasons 1–3, 5"; null for a movie and for a series asked for as a whole. */
export function askedSeasons({ seasons }: MyRequest, t: Translate): string | null {
  if (seasons.length === 0) return null;
  if (seasons.length === 1) return t('detail.season', { number: seasons[0]! });
  return t('requests.askedSeasons', {
    seasons: seasonRanges([...seasons].sort((a, b) => a - b)),
  });
}

/** "Season 1: 8 of 8 episodes · Season 2: 3 of 10 episodes" of a request that is there in part. */
export function seasonsThere({ state, season_progress }: MyRequest, t: Translate): string {
  if (state !== 'partially_available') return '';
  return season_progress
    .map(({ season_number: number, episodes_available: there, episodes_aired: count }) => {
      // The library may not know yet how many have aired.
      const episodes =
        count > 0
          ? t(count === 1 ? 'detail.seasonProgressOne' : 'detail.seasonProgress', {
              watched: Math.min(there, count),
              count,
            })
          : episodeCountText(there, t);
      return `${t('detail.season', { number })}: ${episodes}`;
    })
    .join(' · ');
}

/** The day of a moment on this TV; the year only when it is not the one of `now`. */
function dayText(iso: string, now: number, lang: Language, format: DateFormat): string {
  const date = today(new Date(iso));
  const thisYear = date.year === new Date(now).getFullYear();
  return formatCalendarDate(date, thisYear ? 'short' : 'medium', lang, format);
}

/** "Requested Dec 1 · changed Dec 3 · through Some App" */
export function historyText(
  { created_at, updated_at, requested_by_app: app }: MyRequest,
  now: number,
  { t, lang, format }: { t: Translate; lang: Language; format: DateFormat },
): string {
  const changed = Date.parse(updated_at) - Date.parse(created_at) > 60_000;
  return [
    t('requests.asked', { date: dayText(created_at, now, lang, format) }),
    changed && t('requests.changed', { date: dayText(updated_at, now, lang, format) }),
    app && t('requests.app', { app }),
  ]
    .filter(Boolean)
    .join(' · ');
}

const PHASES = new Map<string, MessageKey>([
  ['queued', 'requests.download.queued'],
  ['downloading', 'requests.download.downloading'],
  ['paused', 'requests.download.paused'],
  ['stalled', 'requests.download.stalled'],
  ['importing', 'requests.download.importing'],
  ['import_blocked', 'requests.download.importBlocked'],
]);
/** What the server last heard is too old by then to say when it ends. */
const ESTIMATE_MAX_AGE_MS = 10 * 60_000;

function timeLeft({ phase, estimated_completion_at, updated_at }: Download, now: number) {
  if (phase !== 'downloading' || !estimated_completion_at) return null;
  const left = Date.parse(estimated_completion_at) - now;
  if (left <= 0 || now - Date.parse(updated_at) > ESTIMATE_MAX_AGE_MS) return null;
  return Math.ceil(left / 60_000);
}

/** How far a download is: its percentage for a bar, if it is known, and all of it in words. */
export function downloadInfo(
  download: Download,
  now: number,
  t: Translate,
): { percent: number | null; text: string } {
  const phase = PHASES.get(download.phase);
  const percent =
    phase && download.percent !== undefined ? Math.max(0, Math.min(100, download.percent)) : null;
  const minutes = timeLeft(download, now);
  return {
    percent,
    text: [
      t(phase ?? 'requests.download.downloading'),
      percent !== null && t('requests.download.percent', { percent }),
      minutes !== null && t('requests.download.timeLeft', { time: runtimeChip(minutes, t)! }),
    ]
      .filter(Boolean)
      .join(' · '),
  };
}
