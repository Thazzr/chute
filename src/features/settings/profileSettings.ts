import { useCallback, useEffect, useMemo, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { getPlatform } from '../../platform';
import { useSilo } from '../../app/SiloContext';
import { DATE_FORMATS } from '../../i18n/dates';
import { canonicalLanguageTag } from '../../i18n/languages';
import { parseLibraryIds } from '../library/libraryOrder';
import { documentOf, type BadgeDocument } from '../../ui/media/badges';
import { ORIGINAL_KEYWORD } from './languageChoices';

/** One registry entry: its type lives in `parse`, which returns undefined for an unusable value. */
interface SettingDef<T> {
  /** The manifest revision that added the key; a server below it does not know the key. */
  introducedIn: number;
  default: T;
  parse: (raw: unknown) => T | undefined;
}

const bool = (introducedIn: number, def: boolean): SettingDef<boolean> => ({
  introducedIn,
  default: def,
  parse: (raw) => (typeof raw === 'boolean' ? raw : undefined),
});

const integer = (
  introducedIn: number,
  def: number,
  min: number,
  max: number,
): SettingDef<number> => ({
  introducedIn,
  default: def,
  parse: (raw) =>
    typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max ? raw : undefined,
});

/** An optional integer: null (the default) when unset, and for anything that is not one in range. */
const optionalInteger = (
  introducedIn: number,
  min: number,
  max: number,
): SettingDef<number | null> => ({
  introducedIn,
  default: null,
  parse: (raw) =>
    typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max ? raw : null,
});

/** A boolean the profile may not have chosen: null (inherit the server's) when unset. */
const optionalBool = (introducedIn: number): SettingDef<boolean | null> => ({
  introducedIn,
  default: null,
  parse: (raw) => (typeof raw === 'boolean' ? raw : null),
});

/**
 * A card overlay document as it is stored: null when the profile has none (the server's default
 * applies). A value that is not a document counts as none.
 */
const badgeDocument = (introducedIn: number): SettingDef<BadgeDocument | null> => ({
  introducedIn,
  default: null,
  parse: documentOf,
});

/** A closed set of strings or numbers, as the contract's `enum` value schema. */
const oneOf = <V extends string | number>(
  introducedIn: number,
  values: readonly V[],
  def: V,
): SettingDef<V> => ({
  introducedIn,
  default: def,
  parse: (raw) => values.find((value) => value === raw),
});

/**
 * A list of library ids (positive integers): the cleaned list when the stored value is one (or the
 * JSON of one), null when nothing is stored or the value is no list.
 */
const libraryIdList = (introducedIn: number): SettingDef<number[] | null> => ({
  introducedIn,
  default: null,
  parse: parseLibraryIds,
});

/** A nullable language tag: null (no preference) when unset, and for anything that is not a string. */
const optionalLanguage = (introducedIn: number): SettingDef<string | null> => ({
  introducedIn,
  default: null,
  parse: (raw) => (typeof raw === 'string' ? raw : null),
});

/** An original language's code to the language its titles are described in (a tag or the keyword). */
export type LanguageExceptions = Readonly<Record<string, string>>;

/** The pairs of a stored object that are a language code and a language; anything else is ignored. */
const languageExceptions = (introducedIn: number): SettingDef<LanguageExceptions> => ({
  introducedIn,
  default: {},
  parse: (raw) =>
    typeof raw === 'object' && raw !== null
      ? Object.fromEntries(
          Object.entries(raw as Record<string, unknown>).filter(
            (pair): pair is [string, string] =>
              /^[a-z]{2,3}$/.test(pair[0]) &&
              typeof pair[1] === 'string' &&
              (pair[1] === ORIGINAL_KEYWORD || canonicalLanguageTag(pair[1]) !== null),
          ),
        )
      : undefined,
});

export interface SubtitleAppearance {
  fontSize: 'small' | 'medium' | 'large' | 'xlarge' | 'xxlarge';
  fontFamily: string;
  fontColor: string;
  backgroundColor: string;
  backgroundStyle: 'box' | 'shadow' | 'outline' | 'none';
  backgroundOpacity: number;
  textOpacity: number;
  textOutline: boolean;
  textOutlineColor: string;
  position: 'bottom' | 'lower-third' | 'top';
}

export const DEFAULT_SUBTITLE_APPEARANCE: SubtitleAppearance = {
  fontSize: 'large',
  fontFamily: 'sans-serif',
  fontColor: '#ffffff',
  backgroundColor: '#000000',
  backgroundStyle: 'box',
  backgroundOpacity: 75,
  textOpacity: 100,
  textOutline: false,
  textOutlineColor: '#000000',
  position: 'bottom',
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
// The contract's family pattern: no control characters, quotes, separators, brackets or a leading
// space, so the name stays safe to put into CSS.
// eslint-disable-next-line no-control-regex
const FONT_FAMILY = /^[^\x00-\x1f"'(){};:,\\/ ][^\x00-\x1f"'(){};:,\\/]*$/;

type FieldCheck = (raw: unknown) => boolean;
const oneOfFields =
  (values: readonly string[]): FieldCheck =>
  (raw) =>
    typeof raw === 'string' && values.includes(raw);
const intIn =
  (min: number, max: number): FieldCheck =>
  (raw) =>
    typeof raw === 'number' && Number.isInteger(raw) && raw >= min && raw <= max;
const colour: FieldCheck = (raw) => typeof raw === 'string' && HEX_COLOR.test(raw);

const APPEARANCE_FIELDS: Record<keyof SubtitleAppearance, FieldCheck> = {
  fontSize: oneOfFields(['small', 'medium', 'large', 'xlarge', 'xxlarge']),
  fontFamily: (raw) => typeof raw === 'string' && raw.length <= 64 && FONT_FAMILY.test(raw),
  fontColor: colour,
  backgroundColor: colour,
  backgroundStyle: oneOfFields(['box', 'shadow', 'outline', 'none']),
  backgroundOpacity: intIn(0, 100),
  textOpacity: intIn(1, 100),
  textOutline: (raw) => typeof raw === 'boolean',
  textOutlineColor: colour,
  position: oneOfFields(['bottom', 'lower-third', 'top']),
};

/**
 * A stored appearance is a sparse override: every valid field is laid over the default, and an
 * invalid or unknown one falls back to the default field instead of dropping the whole object.
 */
const appearance = (introducedIn: number): SettingDef<SubtitleAppearance> => ({
  introducedIn,
  default: DEFAULT_SUBTITLE_APPEARANCE,
  parse: (raw) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
    const stored = raw as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...DEFAULT_SUBTITLE_APPEARANCE };
    for (const field of Object.keys(APPEARANCE_FIELDS) as (keyof SubtitleAppearance)[]) {
      if (APPEARANCE_FIELDS[field](stored[field])) merged[field] = stored[field];
    }
    return merged as unknown as SubtitleAppearance;
  },
});

/** The contract's bounds for the subtitle offset. */
export const SUBTITLE_SYNC_MAX_MS = 10_000;
/** The manifest revision that added the `profile` scope for `player.subtitle_sync_ms`. */
export const SUBTITLE_SYNC_PROFILE_SCOPE_REVISION = 19;

export const SKIP_SECONDS = [5, 10, 15, 30, 45, 60, 90] as const;
// The deprecated `original` is not listed: it parses as absent, so it reads as the default, Auto.
const QUALITIES = ['auto', '480p', '720p', '1080p', '2160p'] as const;

/**
 * The settings the app reads from the active profile's effective values (settings contract v1),
 * each with its type, default and the manifest revision that introduced it. A server whose
 * `manifest_revision` is lower does not know a key, and asking for an unknown key fails the whole
 * read, so such a key is never sent and its default applies. A value of the wrong type or outside
 * its range is treated as absent, so a bad answer can never break a screen.
 */
export const PROFILE_SETTINGS = {
  'tv.live_buffer_seconds': oneOf(39, [0, 5, 10] as const, 0),
  // The language of the app's own menus and messages; null = "Match device" (the TV's language).
  // The server knows it from revision 28 and it applies per device.
  'ui.app_language': optionalLanguage(28),
  'ui.title_art': bool(16, true),
  // How the app is drawn for this viewer (see `ProfileReadability`).
  'ui.text_scale': oneOf(1, ['default', 'large', 'x-large'] as const, 'default'),
  'ui.text_weight': oneOf(1, ['default', 'strong'] as const, 'default'),
  'ui.high_contrast': bool(1, false),
  'ui.time_format': oneOf(1, ['auto', '12h', '24h'] as const, 'auto'),
  // How the app writes a calendar date; profile scope only (see `../../i18n/dates`).
  'ui.date_format': oneOf(1, DATE_FORMATS, 'auto'),
  // The badges on cards. Null = the profile has no preference (the server's default
  // applies); the switch came with manifest revision 8, the choices for the server's own badges with 38.
  'ui.card_overlays': badgeDocument(1),
  'ui.card_overlays_enabled': optionalBool(8),
  'ui.custom_card_overlays': badgeDocument(38),
  // Home, which the server builds: how Next Up episodes sit among the rows, whether a show with a
  // new episode moves to the front, and whether finished titles leave the ordinary rows. The
  // server's default of the first two can be changed by an administrator, so the registry's value
  // only stands until the answer arrives.
  'ui.next_up_mode': oneOf(1, ['combined', 'separate'] as const, 'combined'),
  'ui.next_up_new_releases_first': bool(18, false),
  'home.hide_watched_items': bool(12, false),
  // The libraries the profile hid, and the order it put them in (ids of the app's libraries).
  'ui.disabled_library_ids': libraryIdList(1),
  'ui.library_order': libraryIdList(1),
  // The language titles, descriptions and artwork are served in; null = the library's default. The
  // keyword `x-silo-original` stands for each title's original language.
  'catalog.metadata_language': optionalLanguage(1),
  // Where titles of one original language are served in another one than that.
  'catalog.metadata_language_overrides': languageExceptions(3),
  'catalog.hide_unwatched_episode_images': bool(17, false),
  'catalog.hide_unwatched_episode_overviews': bool(17, false),
  'ui.theme_music_enabled': bool(11, false),
  'ui.theme_music_loop': bool(11, false),
  'playback.intro_skip_mode': oneOf(7, ['never', 'ask', 'always'] as const, 'ask'),
  // The spoken language the server plans a playback with; null = each title's original language.
  'playback.audio_language': optionalLanguage(1),
  'playback.auto_skip_recap': bool(1, false),
  'playback.auto_skip_credits': bool(1, false),
  'playback.auto_play_next': bool(1, true),
  // The line above the skip pill; the server knows both from revision 24 and they apply per device.
  'playback.show_marker_confidence': bool(24, false),
  'playback.show_marker_source': bool(24, false),
  // "Show Next Up": whether the end screen comes before the end of an episode, and how many seconds
  // before it. A server that does not know the first key (below revision 33) counts as on.
  'playback.next_up_enabled': bool(33, true),
  'playback.next_up_prompt_seconds': integer(1, 30, 0, 120),
  'playback.preferred_quality': oneOf(1, QUALITIES, 'auto'),
  'playback.subtitle_appearance': appearance(1),
  // Which subtitle a playback starts with (see ../../playback/subtitleAuto.ts); the watch data
  // carries the per-title merge of these, so the registry is the fallback for a title that has none.
  'playback.subtitle_mode': oneOf(1, ['auto', 'always', 'off'] as const, 'auto'),
  'playback.subtitle_language': optionalLanguage(1),
  'playback.show_forced_subtitles': bool(1, true),
  // Kbit/s; null = uncapped. Sent as `bandwidth_cap_kbps` on every start and replan.
  'playback.max_bitrate_kbps': optionalInteger(1, 100, 200000),
  // What to do on Auto when playback keeps buffering; the server knows the key from revision 23.
  'playback.buffering_quality_mode': oneOf(23, ['never', 'ask', 'always'] as const, 'always'),
  // Enums in the contract (not free integers), stored for the profile only.
  'player.video_skip_back_seconds': oneOf(9, SKIP_SECONDS, 10),
  'player.video_skip_forward_seconds': oneOf(9, SKIP_SECONDS, 30),
  // Subtitle delay in ms (positive = later). Written at `profile` from revision 19, before that at
  // `profile_device`.
  'player.subtitle_sync_ms': integer(1, 0, -SUBTITLE_SYNC_MAX_MS, SUBTITLE_SYNC_MAX_MS),
} as const satisfies Record<string, SettingDef<unknown>>;

export type ProfileSettingKey = keyof typeof PROFILE_SETTINGS;
export type SettingValues = {
  [K in ProfileSettingKey]: (typeof PROFILE_SETTINGS)[K]['default'];
};

/**
 * `playback.intro_skip_mode` only exists from revision 7. Below that the deprecated boolean
 * stands in for it (true = always, false = ask); from 7 on the server mirrors both, so only the
 * enum is asked for.
 */
const LEGACY_INTRO_KEY = 'playback.auto_skip_intro';
const LEGACY_INTRO_RETIRED_AT = 7;

const KEYS = Object.keys(PROFILE_SETTINGS) as ProfileSettingKey[];
const DEFS = PROFILE_SETTINGS as Record<string, SettingDef<unknown>>;

export function defaultSettings(): SettingValues {
  const values: Record<string, unknown> = {};
  for (const key of KEYS) values[key] = PROFILE_SETTINGS[key].default;
  return values as SettingValues;
}

/**
 * The keys to ask a server with this manifest revision for: the registry keys it knows, plus the
 * legacy intro-skip boolean while the server is below revision 7.
 */
export function keysKnownAt(manifestRevision: number): string[] {
  const keys: string[] = KEYS.filter(
    (key) => PROFILE_SETTINGS[key].introducedIn <= manifestRevision,
  );
  if (manifestRevision < LEGACY_INTRO_RETIRED_AT) keys.push(LEGACY_INTRO_KEY);
  return keys;
}

/** The defaults, overlaid with every answered item of the expected type; anything else is ignored. */
export function settingValuesFrom(items: readonly { key: string; value?: unknown }[]) {
  const values = defaultSettings() as Record<string, unknown>;
  const answered = new Set<string>();
  for (const item of items) {
    const def = Object.prototype.hasOwnProperty.call(DEFS, item.key) ? DEFS[item.key] : undefined;
    const parsed = def?.parse(item.value);
    if (parsed === undefined) continue;
    values[item.key] = parsed;
    answered.add(item.key);
  }
  if (!answered.has('playback.intro_skip_mode')) {
    const legacy = items.find((item) => item.key === LEGACY_INTRO_KEY)?.value;
    if (typeof legacy === 'boolean') values['playback.intro_skip_mode'] = legacy ? 'always' : 'ask';
  }
  return values as SettingValues;
}

const DEFAULTS = defaultSettings();

/** The scope each answered key's effective value was stored at (`default` when nothing is). */
type SettingSources = Record<string, string>;

const sourcesFrom = (items: readonly { key: string; source: string }[]): SettingSources =>
  Object.fromEntries(items.map((item) => [item.key, item.source]));

const NO_SOURCES: SettingSources = {};

const sourcesKey = (baseUrl: string, profileId: string) => [
  'settings',
  'sources',
  baseUrl,
  profileId,
];

/** The values the server suggests for an open setting (the languages it has seen), per key. */
type SettingSuggestions = Record<string, readonly string[]>;

const suggestionsFrom = (
  items: readonly { key: string; suggested_values?: string[] }[],
): SettingSuggestions =>
  Object.fromEntries(
    items.flatMap((item) => (item.suggested_values ? [[item.key, item.suggested_values]] : [])),
  );

const NO_SUGGESTIONS: SettingSuggestions = {};

const suggestionsKey = (baseUrl: string, profileId: string) => [
  'settings',
  'suggestions',
  baseUrl,
  profileId,
];

const THIRTY_MINUTES = 30 * 60 * 1000;
const ONE_MINUTE = 60 * 1000;

/** What the app is told about the server's settings contract, as a manifest revision or null. */
function useManifestRevision(profileId: string) {
  const { client, baseUrl } = useSilo();
  return useQuery({
    queryKey: ['settings', 'capabilities', baseUrl, profileId],
    enabled: profileId !== '',
    staleTime: THIRTY_MINUTES,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET(
        '/api/v2/settings/contract/capabilities',
        {},
      );
      // A server without the contract answers 404. That is an answer, not a failed read: asking
      // again would change nothing.
      if (response.status === 404) return null;
      if (!data) throw toApiError(error, response);
      // Not offered (or not for this account): everything stays at its default.
      return data.state === 'available' && data.allowed !== false ? data.manifest_revision : null;
    },
  });
}

/** The server's settings manifest revision; null until it answered or when there is no contract. */
export function useSettingsRevision(): number | null {
  const { session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useManifestRevision(profileId).data ?? null;
}

/** Whether the server's settings contract knows this key; false until it answered, or when it has no contract. */
export function useServerKnowsSetting(key: ProfileSettingKey): boolean {
  const { session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const revision = useManifestRevision(profileId).data ?? null;
  return revision !== null && keysKnownAt(revision).includes(key);
}

/**
 * The effective values of the registry keys for the active profile, and whether the server's
 * answer is settled (`known`). Every consumer shares one capability read and one value read. A
 * server without the contract, an unusable answer or a failed read leaves the defaults, so the
 * screens never wait on a failing server.
 */
export function useProfileSettings(): {
  values: SettingValues;
  known: boolean;
  /**
   * Whether the values are the server's own answer: false while it is pending, and after a read
   * that failed (then `values` are only the defaults, which say nothing about the profile).
   */
  answered: boolean;
  /** The scope each value comes from (`profile`, `profile_device`, `default`); see `useHoldsDeviceValue`. */
  sources: SettingSources;
  /** What the server suggests for an open setting, per key (advisory, never an allowlist). */
  suggestions: SettingSuggestions;
} {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const profileId = session.get()?.profileId ?? '';
  const capabilities = useManifestRevision(profileId);
  const revision = capabilities.data ?? null;
  const keys = useMemo(() => (revision === null ? [] : keysKnownAt(revision)), [revision]);

  const effective = useQuery({
    queryKey: ['settings', 'effective', baseUrl, profileId, keys.join(',')],
    enabled: profileId !== '' && keys.length > 0,
    staleTime: ONE_MINUTE,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/settings/values/effective', {
        params: { query: { keys } },
      });
      if (!data) throw toApiError(error, response);
      // Where each value comes from is kept beside the values (see `useHoldsDeviceValue`).
      queryClient.setQueryData(sourcesKey(baseUrl, profileId), sourcesFrom(data.items));
      queryClient.setQueryData(suggestionsKey(baseUrl, profileId), suggestionsFrom(data.items));
      return settingValuesFrom(data.items);
    },
  });

  // Filled by the effective read, never fetched on its own; observed here so it lives as long as
  // the values do (as the suggestions below).
  const sources = useQuery<SettingSources>({
    queryKey: sourcesKey(baseUrl, profileId),
    queryFn: skipToken,
    staleTime: Infinity,
  }).data;

  const suggestions = useQuery<SettingSuggestions>({
    queryKey: suggestionsKey(baseUrl, profileId),
    queryFn: skipToken,
    staleTime: Infinity,
  }).data;

  const values = effective.data ?? DEFAULTS;
  // Without a profile there is nothing to ask. Otherwise the capabilities settle first; the
  // values are awaited only when the server has something to say about them.
  const settled =
    profileId === '' || (!capabilities.isPending && (keys.length === 0 || !effective.isPending));
  // A failed read is tried again for every new reader and counts as pending meanwhile. A reader
  // that already shows the defaults because of it keeps them as known until real values come. A
  // new reader waits, so that nothing starts with the defaults while the values are on their way.
  // No reader outlives its server or profile: changing either opens a screen that is mounted anew.
  const [showsDefaults, setShowsDefaults] = useState(false);
  const hasNoValues = effective.data === undefined;
  if (settled && showsDefaults !== hasNoValues) setShowsDefaults(hasNoValues);
  const known = settled || showsDefaults;
  const answered =
    capabilities.data !== undefined && (keys.length === 0 || effective.data !== undefined);
  return {
    values,
    known,
    answered,
    sources: sources ?? NO_SOURCES,
    suggestions: suggestions ?? NO_SUGGESTIONS,
  };
}

/**
 * Whether this TV holds its own value of `key` and it is the effective one (it outranks the
 * profile's). It comes with the effective read.
 */
export function useHoldsDeviceValue(key: ProfileSettingKey): boolean {
  return useProfileSettings().sources[key] === 'profile_device';
}

/** One setting of the active profile; `known` is false until the server has answered (or failed). */
export function useProfileSetting<K extends ProfileSettingKey>(
  key: K,
): { value: SettingValues[K]; known: boolean } {
  const { values, known } = useProfileSettings();
  return { value: values[key], known };
}

/**
 * The keys whose value this TV may hold and which then outranks the profile's (`profile_device`
 * among their allowed scopes, and the device wins).
 */
const DEVICE_SETTING_KEYS = [
  'tv.live_buffer_seconds',
  'ui.app_language',
  'ui.text_scale',
  'ui.text_weight',
  'ui.high_contrast',
  'ui.theme_music_enabled',
  'ui.theme_music_loop',
  'playback.intro_skip_mode',
  'playback.auto_skip_recap',
  'playback.auto_skip_credits',
  'playback.auto_play_next',
  'playback.show_marker_confidence',
  'playback.show_marker_source',
  'playback.next_up_enabled',
  'playback.next_up_prompt_seconds',
  'playback.preferred_quality',
  'playback.subtitle_appearance',
  'playback.audio_language',
  'playback.subtitle_language',
  'playback.subtitle_mode',
  'playback.show_forced_subtitles',
  'playback.max_bitrate_kbps',
  'playback.buffering_quality_mode',
  'player.subtitle_sync_ms',
] as const satisfies readonly ProfileSettingKey[];

export type DeviceSettingKey = (typeof DEVICE_SETTING_KEYS)[number];

/** Whether this TV may hold its own value of the key, which would outrank the profile's. */
export function hasDeviceScope(key: ProfileSettingKey): key is DeviceSettingKey {
  return (DEVICE_SETTING_KEYS as readonly string[]).includes(key);
}

/**
 * `ui.title_art` can be written at `profile_device` too, but there the profile's value outranks
 * the device's: it is not in `DEVICE_SETTING_KEYS`, so a profile write never clears this TV's
 * value and `useHoldsDeviceValue` never applies to it (see `titleArt.ts`).
 */
type ProfileOutranksDeviceKey = 'ui.title_art';

/**
 * The keys whose new value (or removal) changes what cached reads already hold: watch data carries
 * the per-title audio and subtitle choice, a catalogue read carries titles in the metadata
 * language, Home's rows are built by the server from the Home preferences and the libraries the
 * profile shows, and a card says how complete a series is only for a profile that sees that badge.
 * `ui.library_order` is not here: the app orders the libraries itself.
 */
const SHAPES_CACHED_READS: readonly ProfileSettingKey[] = [
  'playback.audio_language',
  'catalog.metadata_language',
  'catalog.metadata_language_overrides',
  'playback.subtitle_language',
  'playback.subtitle_mode',
  'playback.show_forced_subtitles',
  // The server builds and orders Home's rows with these three, and Home may hold a hidden library's.
  'ui.next_up_mode',
  'ui.next_up_new_releases_first',
  'home.hide_watched_items',
  'ui.disabled_library_ids',
  'ui.card_overlays',
  'ui.card_overlays_enabled',
];

/** The settings a library can hold a value of its own for, which then outranks the profile's and this TV's. */
export const LIBRARY_SETTING_KEYS = [
  'playback.audio_language',
  'playback.subtitle_language',
  'playback.subtitle_mode',
  'playback.show_forced_subtitles',
] as const satisfies readonly ProfileSettingKey[];

export type LibrarySettingKey = (typeof LIBRARY_SETTING_KEYS)[number];

type SettingScope = 'profile' | 'profile_device' | 'profile_library';
/** The keys that can be written at a scope: any at the profile, only the scope's own ones elsewhere. */
type KeyAt<S extends SettingScope> = S extends 'profile_device'
  ? DeviceSettingKey | ProfileOutranksDeviceKey
  : S extends 'profile_library'
    ? LibrarySettingKey
    : ProfileSettingKey;
/** A library's scope needs the library. */
type LibraryAt<S extends SettingScope> = S extends 'profile_library'
  ? [libraryId: string]
  : [libraryId?: undefined];

/** The cached values a write changes: the library's own ones, or the profile's effective ones. */
export const writtenValuesKey = (baseUrl: string, profileId: string, libraryId?: string) =>
  libraryId === undefined
    ? ['settings', 'effective', baseUrl, profileId]
    : ['settings', 'library', baseUrl, profileId, libraryId];

/**
 * Writes one setting of the active profile at `scope` and puts the stored value into the cache of
 * that scope (see `writtenValuesKey`), so every consumer follows at once. Rejects when the write
 * fails; the caller decides whether that is worth telling the viewer.
 */
export function useSetProfileSettingAt<S extends SettingScope>(
  scope: S,
  ...[libraryId]: LibraryAt<S>
) {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  return useCallback(
    async <K extends KeyAt<S>>(key: K, value: SettingValues[K]): Promise<void> => {
      const profileId = session.get()?.profileId ?? '';
      if (profileId === '') throw new Error('No profile is open');
      const { data, error, response } = await client.PUT('/api/v2/settings/values/{key}', {
        params: {
          path: { key },
          query: { scope, library_id: libraryId },
        },
        body: { value },
      });
      if (!data) throw toApiError(error, response);
      // The server normalizes what it stores; follow its answer, falling back to what was sent.
      const stored = DEFS[key]!.parse(data.value) ?? value;
      queryClient.setQueriesData<Partial<SettingValues>>(
        { queryKey: writtenValuesKey(baseUrl, profileId, libraryId) },
        (old) => (old ? { ...old, [key]: stored } : old),
      );
      // A read in use is fetched again at once, any other when a page next uses it.
      if (SHAPES_CACHED_READS.includes(key)) {
        void queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] !== 'settings',
        });
      }
    },
    [client, baseUrl, session, queryClient, scope, libraryId],
  );
}

/**
 * The effective values as the cache holds them when it is called, for a write that runs later than
 * the press that asked for it; undefined while the server has not answered.
 */
export function useReadCachedSettings() {
  const { baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      queryClient.getQueriesData<SettingValues>({
        queryKey: writtenValuesKey(baseUrl, session.get()?.profileId ?? ''),
        type: 'active',
      })[0]?.[1],
    [queryClient, baseUrl, session],
  );
}

/**
 * Reads the effective values again, and resolves once they have answered. A write puts its value
 * into the cache but not where the value comes from; this brings the sources up to date too.
 */
export function useRereadEffectiveSettings() {
  const { baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: ['settings', 'effective', baseUrl, session.get()?.profileId ?? ''],
      }),
    [queryClient, baseUrl, session],
  );
}

/**
 * Removes the stored value of one setting at `scope`, so what lies under it (the profile's value,
 * or the default) applies again: the effective values are read anew, and a library's own ones lose
 * the key. A 404 (nothing was stored there) counts as done. Rejects when the delete fails.
 */
export function useResetProfileSettingAt<S extends SettingScope>(
  scope: S,
  ...[libraryId]: LibraryAt<S>
) {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  return useCallback(
    async (key: KeyAt<S>): Promise<void> => {
      const profileId = session.get()?.profileId ?? '';
      if (profileId === '') throw new Error('No profile is open');
      const { error, response } = await client.DELETE('/api/v2/settings/values/{key}', {
        params: {
          path: { key },
          query: { scope, library_id: libraryId },
        },
      });
      if (!response.ok && response.status !== 404) throw toApiError(error, response);
      // As after a write: what the key shapes in cached reads is read again.
      if (SHAPES_CACHED_READS.includes(key)) {
        void queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] !== 'settings',
        });
      }
      const queryKey = writtenValuesKey(baseUrl, profileId, libraryId);
      if (libraryId !== undefined) {
        // The cache holds only what the library has of its own, so there is nothing to ask for.
        queryClient.setQueriesData<Partial<SettingValues>>(
          { queryKey },
          (old) =>
            old && Object.fromEntries(Object.entries(old).filter(([other]) => other !== key)),
        );
        return;
      }
      // Resolves once the active reads have answered, so the caller can show what applies now.
      await queryClient.invalidateQueries({ queryKey });
    },
    [client, baseUrl, session, queryClient, scope, libraryId],
  );
}

/** Removes this TV's own value of one setting, so the profile's value (or the default) applies. */
export function useResetProfileDeviceSetting() {
  return useResetProfileSettingAt('profile_device');
}

/**
 * Reads the values, the libraries' own ones too, again when the app comes back to the foreground (a
 * relaunch, or the page becoming visible), since they may have been changed on another device
 * meanwhile. Rendered once per signed-in server.
 */
export function ProfileSettingsSync() {
  const queryClient = useQueryClient();
  const { baseUrl } = useSilo();
  useEffect(() => {
    const reread = () => {
      void queryClient.invalidateQueries({ queryKey: ['settings', 'effective', baseUrl] });
      void queryClient.invalidateQueries({ queryKey: ['settings', 'library', baseUrl] });
    };
    const offRelaunch = getPlatform().onRelaunch(reread);
    const onVisible = () => {
      if (document.visibilityState === 'visible') reread();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      offRelaunch();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [queryClient, baseUrl]);
  return null;
}
