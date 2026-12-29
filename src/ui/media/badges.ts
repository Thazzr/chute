// The card overlay badges ("1080p", "DV", "EAC3", "BluRay", ...) the profile chose to see on its
// cards: the registry of the ids Silo knows, the parser of the stored document
// (`ui.card_overlays`, version 2) and the layout rules. Pure functions; the settings reads are in
// `CardPrefs.tsx`. The TV draws every document in one look, so presets, styles and icons in the
// document are ignored, and so is any id this registry does not draw.
import type { Language, MessageKey } from '../../i18n';
import { languageName } from '../../i18n/languages';
import type { CatalogItem } from './cardInfo';
import type { ServerBadge } from './serverBadges';

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/**
 * Where a badge sits on the art. The top-right corner is not one of them: the watch status lives
 * there, so no badge is ever placed in it.
 */
export type BadgePosition =
  'top-left' | 'bottom-left' | 'bottom-right' | 'left-edge' | 'right-edge';

export const BADGE_POSITIONS: readonly BadgePosition[] = [
  'top-left',
  'bottom-left',
  'bottom-right',
  'left-edge',
  'right-edge',
];

/** How many badges a corner and an edge rail hold; the rest are dropped. */
const CORNER_CAP = 3;
const EDGE_CAP = 4;

const capOf = (position: BadgePosition) =>
  position === 'left-edge' || position === 'right-edge' ? EDGE_CAP : CORNER_CAP;

/** What the badges read of an item, all of it optional: a season has only its `availability`. */
export type BadgeItem = Pick<
  CatalogItem,
  | 'advisory_age'
  | 'availability'
  | 'content_rating'
  | 'custom_overlays'
  | 'networks'
  | 'original_language'
  | 'overlay_summary'
  | 'rating_imdb'
  | 'rating_rt_audience'
  | 'rating_rt_critic'
  | 'rating_tmdb'
  | 'runtime'
  | 'show_status'
  | 'studios'
  | 'year'
>;

interface BadgeContext {
  t: Translate;
  lang: Language;
}

interface BadgeDef {
  id: string;
  position: BadgePosition;
  enabled: boolean;
  /** The tint of the badge's fill; the document may override it with `accentColor`. */
  accent?: string;
  /** The tint where it depends on the item's data; `accentColor` overrides it too. */
  accentOf?: (item: BadgeItem) => string;
  /** The badge's text for an item, or null when the item has no data for it. */
  text: (item: BadgeItem, context: BadgeContext) => string | null;
  /** A rating without the mark of its source, for which a picture beside it stands. */
  score?: (item: BadgeItem) => string | null;
}

const nonEmpty = (value: string | undefined): string | null => (value?.trim() ? value : null);
const firstName = (names: string[] | undefined): string | null =>
  names?.map((name) => name.trim()).find(Boolean) ?? null;

/**
 * The web's resolution label: "2160p", "4k" and "uhd" are "4K", "4320p" and "8k" are "8K", a
 * number with a "p" is kept in lower case, anything else is upper-cased.
 */
function resolutionText(resolution: string | undefined): string | null {
  const trimmed = resolution?.trim();
  if (!trimmed) return null;
  const value = trimmed.toLowerCase();
  // "4k" and "8k" need no branch: upper-casing gives the same label.
  if (value === '2160p' || value === 'uhd') return '4K';
  if (value === '4320p') return '8K';
  if (/^\d+p$/.test(value)) return value;
  return trimmed.toUpperCase();
}

/** The dynamic range as the combined badges show it: any Dolby Vision is "DV", "HDR10+" stays, the rest is "HDR". */
function compactHdr(hdr: string | undefined): string | null {
  if (!hdr?.trim()) return null;
  if (hdr.includes('DV') || hdr.includes('Dolby Vision')) return 'DV';
  return hdr.includes('HDR10+') ? 'HDR10+' : 'HDR';
}

/** "1h 58m", or "45m" under an hour. */
function runtimeText(minutes: number | undefined): string | null {
  if (!minutes || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

const outOfTen = (score: number | undefined): string | null =>
  score === undefined ? null : (Math.round(score * 10) / 10).toFixed(1);
const percent = (score: number | undefined): string | null =>
  score === undefined ? null : `${Math.round(score)}%`;

/** A rating's text: the mark of its source, then the score. */
function rating(
  mark: string | ((t: Translate) => string),
  score: (item: BadgeItem) => string | null,
): Pick<BadgeDef, 'text' | 'score'> {
  return {
    score,
    text: (item, { t }) => {
      const value = score(item);
      return value === null ? null : `${typeof mark === 'string' ? mark : mark(t)} ${value}`;
    },
  };
}

type ShowStatus = 'Returning' | 'Ended' | 'Cancelled' | 'Upcoming';

const SHOW_STATUSES = new Map<string, ShowStatus>([
  ['returning', 'Returning'],
  ['returning series', 'Returning'],
  ['continuing', 'Returning'],
  ['in_production', 'Returning'],
  ['in production', 'Returning'],
  ['ended', 'Ended'],
  ['cancelled', 'Cancelled'],
  ['canceled', 'Cancelled'],
  ['upcoming', 'Upcoming'],
  ['planned', 'Upcoming'],
]);

const SHOW_STATUS_KEYS: Record<ShowStatus, MessageKey> = {
  Returning: 'card.status.returning',
  Ended: 'card.status.ended',
  Cancelled: 'card.status.cancelled',
  Upcoming: 'card.status.upcoming',
};

const knownStatus = (status: string | undefined) =>
  SHOW_STATUSES.get(status?.trim().toLowerCase() ?? '');

/** The known statuses in the app's language, any other value as the server sent it. */
function showStatusText(status: string | undefined, t: Translate): string | null {
  const known = knownStatus(status);
  return known ? t(SHOW_STATUS_KEYS[known]) : status?.trim() || null;
}

/** Nothing of the series or season is missing; null without data. */
function isComplete({ availability }: BadgeItem): boolean | null {
  if (!availability || availability.total <= 0) return null;
  return availability.have >= availability.total;
}

/**
 * The ids the app draws, in the order Silo's web app lists them (the default order within a
 * position), with the web's default position and whether a profile without a document sees it.
 * The request status, the IMDb Top 250 and the Rotten Tomatoes certified-fresh ids are not here:
 * a library item has no request, and the other two have no data on either API shape yet.
 */
const REGISTRY: readonly BadgeDef[] = [
  {
    id: 'resolution',
    position: 'top-left',
    enabled: true,
    text: (item) => resolutionText(item.overlay_summary?.resolution),
  },
  {
    id: 'hdr',
    position: 'top-left',
    enabled: true,
    text: (item) => nonEmpty(item.overlay_summary?.hdr),
  },
  {
    id: 'resolution_hdr',
    position: 'top-left',
    enabled: false,
    text: (item) => {
      const resolution = resolutionText(item.overlay_summary?.resolution);
      if (!resolution) return null;
      const hdr = compactHdr(item.overlay_summary?.hdr);
      return hdr ? `${resolution} ${hdr}` : resolution;
    },
  },
  {
    id: 'resolution_hdr_audio',
    position: 'top-left',
    enabled: false,
    text: (item) =>
      [
        resolutionText(item.overlay_summary?.resolution),
        compactHdr(item.overlay_summary?.hdr),
        nonEmpty(item.overlay_summary?.audio),
      ]
        .filter(Boolean)
        .join(' ') || null,
  },
  {
    id: 'audio',
    position: 'top-left',
    enabled: true,
    text: (item) => nonEmpty(item.overlay_summary?.audio),
  },
  {
    id: 'audio_channels',
    position: 'top-left',
    enabled: false,
    text: (item) => nonEmpty(item.overlay_summary?.audio_channels),
  },
  {
    id: 'video_codec',
    position: 'top-left',
    enabled: false,
    text: (item) => nonEmpty(item.overlay_summary?.video_codec),
  },
  {
    id: 'container',
    position: 'bottom-left',
    enabled: false,
    text: (item) => nonEmpty(item.overlay_summary?.container),
  },
  {
    id: 'aspect_ratio',
    position: 'bottom-right',
    enabled: false,
    text: (item) => nonEmpty(item.overlay_summary?.aspect_ratio),
  },
  {
    id: 'release_type',
    position: 'bottom-left',
    enabled: true,
    text: (item) => nonEmpty(item.overlay_summary?.release_type),
  },
  {
    id: 'edition',
    position: 'bottom-left',
    enabled: false,
    text: (item) => nonEmpty(item.overlay_summary?.edition),
  },
  {
    id: 'multi_audio',
    position: 'bottom-right',
    enabled: false,
    text: (item, { t }) => (item.overlay_summary?.multi_audio ? t('card.badge.multiAudio') : null),
  },
  {
    id: 'multi_sub',
    position: 'bottom-right',
    enabled: false,
    text: (item) => (item.overlay_summary?.multi_sub ? 'CC' : null),
  },
  {
    id: 'rating_imdb',
    position: 'left-edge',
    enabled: false,
    accent: '#f5c518',
    ...rating('IMDb', (item) => outOfTen(item.rating_imdb)),
  },
  {
    id: 'rating_tmdb',
    position: 'left-edge',
    enabled: false,
    accent: '#01b4e4',
    ...rating('TMDB', (item) => outOfTen(item.rating_tmdb)),
  },
  {
    id: 'rating_rt',
    position: 'left-edge',
    enabled: false,
    accent: '#fa320a',
    ...rating('RT', (item) => percent(item.rating_rt_critic)),
  },
  {
    id: 'rating_rt_audience',
    position: 'left-edge',
    enabled: false,
    accent: '#fa6400',
    ...rating(
      (t) => t('card.badge.rtAudience'),
      (item) => percent(item.rating_rt_audience),
    ),
  },
  {
    id: 'content_rating',
    position: 'bottom-right',
    enabled: false,
    text: (item) => nonEmpty(item.content_rating),
  },
  {
    id: 'advisory_age',
    position: 'bottom-right',
    enabled: false,
    text: (item) =>
      item.advisory_age !== undefined && item.advisory_age > 0 ? `${item.advisory_age}+` : null,
  },
  {
    id: 'year',
    position: 'bottom-left',
    enabled: false,
    text: (item) => ((item.year ?? 0) > 0 ? String(item.year) : null),
  },
  {
    id: 'runtime',
    position: 'bottom-left',
    enabled: false,
    text: (item) => runtimeText(item.runtime),
  },
  {
    id: 'original_language',
    position: 'bottom-left',
    enabled: false,
    text: (item, { lang }) => languageName(item.original_language, lang),
  },
  {
    id: 'studio',
    position: 'bottom-right',
    enabled: false,
    text: (item) => firstName(item.studios),
  },
  {
    id: 'network',
    position: 'bottom-right',
    enabled: false,
    text: (item) => firstName(item.networks),
  },
  {
    id: 'show_status',
    position: 'right-edge',
    enabled: false,
    text: (item, { t }) => showStatusText(item.show_status, t),
  },
  {
    id: 'availability',
    position: 'top-left',
    enabled: false,
    accentOf: (item) => (isComplete(item) ? '#21c452' : '#f59e0b'),
    text: (item, { t }) => {
      const complete = isComplete(item);
      if (complete === null) return null;
      return complete
        ? t('card.badge.complete')
        : `${item.availability!.have}/${item.availability!.total}`;
    },
  },
];

/**
 * The generic glyphs a badge can carry, as the web's icon ids (Lucide icons). The web's brand
 * wordmarks (Dolby Vision, Atmos, HDR10, HDR, AV1) are not here: a badge that has one keeps its
 * text.
 */
export type BadgeGlyph =
  | 'monitor'
  | 'volume'
  | 'film'
  | 'layout'
  | 'languages'
  | 'subtitles'
  | 'shield'
  | 'users'
  | 'clock'
  | 'globe'
  | 'building'
  | 'tv'
  | 'check';

/** The glyph of a badge id for an item; null where the web draws a wordmark or no icon at all. */
const GLYPHS: Record<string, BadgeGlyph | ((item: BadgeItem) => BadgeGlyph | null)> = {
  resolution: 'monitor',
  audio: (item) => (item.overlay_summary?.audio?.toLowerCase() === 'atmos' ? null : 'volume'),
  audio_channels: 'volume',
  video_codec: (item) => (item.overlay_summary?.video_codec === 'AV1' ? null : 'film'),
  aspect_ratio: 'layout',
  multi_audio: 'languages',
  multi_sub: 'subtitles',
  content_rating: 'shield',
  advisory_age: 'users',
  runtime: 'clock',
  original_language: 'globe',
  studio: 'building',
  network: 'tv',
  show_status: 'tv',
  availability: (item) => (isComplete(item) ? 'check' : null),
};

function glyphOf(id: string, item: BadgeItem): BadgeGlyph | null {
  const glyph = GLYPHS[id];
  return typeof glyph === 'function' ? glyph(item) : (glyph ?? null);
}

const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' ');

/**
 * The value a picture is chosen for: what the API sends, not the text on the badge. Only the
 * badges listed here take a picture for a value.
 */
const VALUE_KEYS: Record<string, (item: BadgeItem) => string | null | undefined> = {
  resolution: (item) => item.overlay_summary?.resolution,
  hdr: (item) => item.overlay_summary?.hdr,
  resolution_hdr: ({ overlay_summary: file }) => joined(file?.resolution, file?.hdr),
  resolution_hdr_audio: ({ overlay_summary: file }) =>
    joined(file?.resolution, file?.hdr, file?.audio),
  audio: (item) => item.overlay_summary?.audio,
  audio_channels: (item) => item.overlay_summary?.audio_channels,
  video_codec: (item) => item.overlay_summary?.video_codec,
  container: (item) => item.overlay_summary?.container,
  aspect_ratio: (item) => item.overlay_summary?.aspect_ratio,
  release_type: (item) => item.overlay_summary?.release_type,
  edition: (item) => item.overlay_summary?.edition,
  content_rating: (item) => item.content_rating,
  original_language: (item) => item.original_language,
  studio: (item) => firstName(item.studios),
  network: (item) => firstName(item.networks),
  show_status: (item) => knownStatus(item.show_status) ?? item.show_status,
};

/** A combined badge hides the badges whose information it already shows, widest first. */
const COMBINED: readonly (readonly [string, readonly string[]])[] = [
  ['resolution_hdr_audio', ['resolution', 'hdr', 'audio', 'resolution_hdr']],
  ['resolution_hdr', ['resolution', 'hdr']],
];

/**
 * The web's presets that draw glyphs unless a badge says otherwise (its `preferIcon`); classic,
 * minimal, square and band, and any unknown or missing preset, do not. The TV draws every preset
 * in one look, so this is all it takes from a preset.
 */
const PRESETS_WITH_ICONS = ['vibrant', 'pill', 'plate'];

interface BadgeSetting {
  enabled: boolean;
  position: BadgePosition;
  accent?: string;
  /** Overrides the preset's preference for this badge. */
  showIcon?: boolean;
  /** The picture beside the text, by its `ref`. */
  image?: string;
  /** The pictures that replace the badge while it shows a value (`VALUE_KEYS`), by their `ref`. */
  valueImages?: Readonly<Record<string, string>>;
}

/** A picture an administrator uploaded for badges. */
export interface BadgePicture {
  url: string;
  /** Its width over its height. */
  ratio: number;
}

/** The pictures the server lists, by their `ref`. A badge that names another one keeps its text. */
export type BadgePictures = ReadonlyMap<string, BadgePicture>;

/** A complete document: every id of the registry has its setting. */
export interface BadgePrefs {
  /** The ids the document ranks, in its order; the rest follow in registry order. */
  order: readonly string[];
  /** Whether the document's preset draws glyphs on badges that do not say so themselves. */
  preferIcon: boolean;
  items: Readonly<Record<string, BadgeSetting>>;
  /** The server's pictures; absent on a server without any. */
  pictures?: BadgePictures;
  /** The badges the server defines itself, in their order; absent on a server without any. */
  server?: readonly ServerBadge[];
}

export const isPosition = (value: unknown): value is BadgePosition =>
  typeof value === 'string' && (BADGE_POSITIONS as readonly string[]).includes(value);

export const isHexColour = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A document is version 2 when it says so, or has a preset and an items map; anything else is the
 * old flat map of id to setting.
 */
function itemsOf(document: Record<string, unknown>): Record<string, unknown> {
  const isV2 =
    document.version === 2 || (typeof document.preset === 'string' && isRecord(document.items));
  const items = isV2 ? document.items : document;
  return isRecord(items) ? items : {};
}

/** The entries of a stored map of values to pictures that name one. */
export const valueImagesOf = (stored: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(stored).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );

function settingOf(def: BadgeDef, stored: unknown): BadgeSetting {
  const setting: BadgeSetting = { enabled: def.enabled, position: def.position };
  if (def.accent) setting.accent = def.accent;
  if (!isRecord(stored)) return setting;
  if (typeof stored.enabled === 'boolean') setting.enabled = stored.enabled;
  // Documents written before the top-right held the watch status may still name it; the badge
  // moves to the rail on the same side.
  if (stored.position === 'top-right') setting.position = 'right-edge';
  else if (isPosition(stored.position)) setting.position = stored.position;
  if (isHexColour(stored.accentColor)) setting.accent = stored.accentColor;
  if (typeof stored.showIcon === 'boolean') setting.showIcon = stored.showIcon;
  if (typeof stored.image === 'string') setting.image = stored.image;
  if (isRecord(stored.valueImages)) setting.valueImages = valueImagesOf(stored.valueImages);
  return setting;
}

export function documentOf(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isRecord(raw) ? raw : null;
}

/**
 * Reads a stored or server-default document (an object, or the same as a JSON string). Unknown
 * ids and fields are ignored and a missing or invalid field keeps the registry's default. Null
 * when there is no usable document, which means "no preference".
 */
export function parseBadgePrefs(raw: unknown): BadgePrefs | null {
  const document = documentOf(raw);
  if (document === null) return null;
  const stored = itemsOf(document);
  const items: Record<string, BadgeSetting> = {};
  for (const def of REGISTRY) {
    items[def.id] = settingOf(def, stored[def.id]);
  }
  const known = new Set(REGISTRY.map((def) => def.id));
  const order = Array.isArray(document.order)
    ? document.order.filter((id): id is string => typeof id === 'string' && known.has(id))
    : [];
  const preset = typeof document.preset === 'string' ? document.preset : 'classic';
  return { order, preferIcon: PRESETS_WITH_ICONS.includes(preset), items };
}

/** What a profile sees that has no preference and whose server has no default: the registry's own. */
export function defaultBadgePrefs(): BadgePrefs {
  return parseBadgePrefs({}) as BadgePrefs;
}

/**
 * The document the cards draw, or null for no badges at all. The profile's own document wins, then
 * the server's default document, then the registry's defaults. The two switches inherit the same
 * way: the profile's explicit choice, else the server's (`enabled !== false`).
 */
export function resolveBadgePrefs(input: {
  profileDocument: BadgePrefs | null;
  profileEnabled: boolean | null;
  serverDefaults: string | undefined;
  serverEnabled: boolean | undefined;
}): BadgePrefs | null {
  const enabled = input.profileEnabled ?? input.serverEnabled !== false;
  if (!enabled) return null;
  return input.profileDocument ?? parseBadgePrefs(input.serverDefaults) ?? defaultBadgePrefs();
}

export interface Badge {
  id: string;
  text: string;
  accent?: string;
  /** The generic glyph drawn before the text; only when the document asks for it. */
  glyph?: BadgeGlyph;
  /** Drawn in the glyph's place. */
  picture?: BadgePicture;
  /** The text beside that picture where it differs: a rating without the mark of its source. */
  score?: string;
  /** Drawn in place of the whole badge. */
  replacement?: BadgePicture;
}

export type CardBadges = Record<BadgePosition, Badge[]>;

/**
 * The badges an item shows in each position: the enabled ones that have data for the item, a
 * combined badge in place of the ones it covers, ranked by the document's order, then the server's
 * own, cut to what a corner or an edge rail holds.
 */
export function cardBadges(item: BadgeItem, prefs: BadgePrefs, context: BadgeContext): CardBadges {
  const result: CardBadges = {
    'top-left': [],
    'bottom-left': [],
    'bottom-right': [],
    'left-edge': [],
    'right-edge': [],
  };
  const covered = new Set<string>();
  for (const [combined, covers] of COMBINED) {
    if (prefs.items[combined]?.enabled) covers.forEach((id) => covered.add(id));
  }
  const rank = new Map(prefs.order.map((id, index) => [id, index]));
  // The sort is stable, so badges the document does not rank keep the registry's order.
  const ranked = REGISTRY.filter(
    (def) => prefs.items[def.id]?.enabled && !covered.has(def.id),
  ).sort((a, b) => (rank.get(a.id) ?? REGISTRY.length) - (rank.get(b.id) ?? REGISTRY.length));
  for (const def of ranked) {
    const setting = prefs.items[def.id]!;
    const stack = result[setting.position];
    const text = def.text(item, context);
    if (text === null || stack.length >= capOf(setting.position)) continue;
    const accent = setting.accent ?? def.accentOf?.(item);
    const glyph = (setting.showIcon ?? prefs.preferIcon) ? glyphOf(def.id, item) : null;
    const pictureOf = (ref: string | undefined) => prefs.pictures?.get(ref ?? '');
    const picture = pictureOf(setting.image);
    const score = picture && def.score?.(item);
    const replacement = pictureOf(setting.valueImages?.[VALUE_KEYS[def.id]?.(item) ?? '']);
    stack.push({
      id: def.id,
      text,
      ...(accent ? { accent } : {}),
      ...(glyph ? { glyph } : {}),
      ...(picture ? { picture } : {}),
      ...(score ? { score } : {}),
      ...(replacement ? { replacement } : {}),
    });
  }
  for (const { id, position, accent, draw } of prefs.server ?? []) {
    const stack = result[position];
    const drawn = draw(item);
    if (drawn === null || stack.length >= capOf(position)) continue;
    stack.push({ id, ...drawn, ...(accent ? { accent } : {}) });
  }
  return result;
}

/**
 * The height of a replacement picture, in text badges with the space under them. Alone or beside
 * one more badge it is 1.6 of them high, about as in the web app; in a fuller stack the pictures
 * share what the texts leave, so a full stack is never higher than one of text badges.
 */
export function pictureSteps(position: BadgePosition, stack: readonly Badge[]): number {
  const pictures = stack.filter(({ replacement }) => replacement).length;
  return Math.min(1.6, (capOf(position) - (stack.length - pictures)) / pictures);
}

/** The rating sources of an item in the order the badges list them: the first with a score is shown alone. */
const RATING_IDS = ['rating_imdb', 'rating_tmdb', 'rating_rt', 'rating_rt_audience'] as const;

/**
 * The one rating a text line shows ("TMDB 7.0"): the first source the item has a score for, as
 * text. The server only sends the sources the administrator shows.
 */
export function primaryRatingText(item: CatalogItem, context: BadgeContext): string | null {
  for (const id of RATING_IDS) {
    const text = REGISTRY.find((def) => def.id === id)?.text(item, context);
    if (text) return text;
  }
  return null;
}
