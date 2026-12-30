import { expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { translate, type MessageKey } from '../../i18n';
import type { DateFormat } from '../../i18n/dates';
import type { Params } from '../../i18n/translate';
import { mediaRequest } from '../../test/requestsFixtures';
import {
  askedSeasons,
  downloadInfo,
  groupRequests,
  historyText,
  seasonsThere,
} from './requestFacts';

type S = components['schemas'];

const t = (key: MessageKey, params?: Params) => translate('en', key, params);
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const minutes = (from: number) => new Date(NOW + from * 60_000).toISOString();

it('groups the requests by what happens next, in the order the server gave them', () => {
  const states = [
    'cancelled',
    'pending',
    'available',
    'failed',
    'a_newer_state',
    'processing',
    'declined',
    'approved',
    'partially_available',
  ];
  const groups = (names: string[]) =>
    groupRequests(names.map((state) => mediaRequest({ state }))).map(({ title, requests }) => [
      t(title),
      requests.map(({ state }) => state),
    ]);
  expect(groups(states)).toEqual([
    ['Needs attention', ['failed', 'declined']],
    ['On the way', ['pending', 'a_newer_state', 'processing', 'approved', 'partially_available']],
    ['In the library', ['available']],
    ['Withdrawn', ['cancelled']],
  ]);
  expect(groups(['available'])).toEqual([['In the library', ['available']]]);
});

it.each<[string, number | null, Partial<S['RequestDownload']>]>([
  ['Downloading · 43% · about 12m left', 43, { estimated_completion_at: minutes(11.5) }],
  ['Downloading · 43% · about 2h 5m left', 43, { estimated_completion_at: minutes(125) }],
  ['Downloading · 43%', 43, {}],
  ['Downloading · 43%', 43, { estimated_completion_at: minutes(0) }],
  [
    'Downloading · 43% · about 5m left',
    43,
    { estimated_completion_at: minutes(5), updated_at: minutes(-10) },
  ],
  ['Downloading · 43%', 43, { estimated_completion_at: minutes(5), updated_at: minutes(-10.1) }],
  ['Downloading', null, { percent: undefined }],
  ['Downloading · 100%', 100, { percent: 104 }],
  ['Downloading · 0%', 0, { percent: -1 }],
  ['Downloading', null, { phase: 'a_newer_phase', estimated_completion_at: minutes(5) }],
  ['Waiting to download', null, { phase: 'queued', percent: undefined }],
  ['Paused · 43%', 43, { phase: 'paused', estimated_completion_at: minutes(5) }],
  ['Stalled · 43%', 43, { phase: 'stalled' }],
  ['Being added · 100%', 100, { phase: 'importing', percent: 100 }],
  ['Waiting to be added · 100%', 100, { phase: 'import_blocked', percent: 100 }],
])('says "%s" of a download', (text, percent, download) => {
  expect(
    downloadInfo(
      { phase: 'downloading', downloads: 1, percent: 43, updated_at: minutes(0), ...download },
      NOW,
      t,
    ),
  ).toEqual({ percent, text });
});

it.each<[string | null, number[]]>([
  [null, []],
  ['Season 2', [2]],
  ['Seasons 1–3, 5', [5, 2, 1, 3]],
])('names the seasons asked for: %s', (text, seasons) => {
  expect(askedSeasons(mediaRequest({ seasons }), t)).toBe(text);
});

it('says of a request that is there in part how much of each season is', () => {
  const season = (season_number: number, episodes_available: number, episodes_aired: number) => ({
    season_number,
    episodes_available,
    episodes_aired,
  });
  const season_progress = [season(1, 9, 8), season(2, 0, 1), season(3, 2, 0)];
  const state = 'partially_available';
  expect(seasonsThere(mediaRequest({ state, season_progress }), t)).toBe(
    'Season 1: 8 of 8 episodes · Season 2: 0 of 1 episode · Season 3: 2 episodes',
  );
  expect(seasonsThere(mediaRequest({ season_progress }), t)).toBe('');
});

it.each<[string, Partial<S['MediaRequest']>, format?: DateFormat]>([
  ['Requested Dec 1', { updated_at: '2026-12-01T10:01:00.000Z' }],
  ['Requested Dec 1 · changed Dec 3', { updated_at: '2026-12-03T10:00:00.000Z' }],
  [
    'Requested Dec 1, 2025 · changed Dec 1 · through Kitchen Tablet',
    { created_at: '2025-12-01T10:00:00.000Z', requested_by_app: 'Kitchen Tablet' },
  ],
  ['Requested 2026-12-01', {}, 'YYYY-MM-DD'],
])('says "%s" of a request', (text, request, format = 'auto') => {
  expect(historyText(mediaRequest(request), NOW, { t, lang: 'en', format })).toBe(text);
});
