import type { Area } from './area.ts';

/** The settings contract: what is stored for the profile and for this TV, and what is in effect. */
export interface SettingsOptions {
  /**
   * The server speaks the settings contract and the profile's `ui.title_art` is this value; an
   * older server (the default) does not know the contract and answers 404.
   */
  titleArt?: boolean;
  /**
   * The server speaks the settings contract and both spoiler settings are this value. The series'
   * first episode is unwatched and the second one is played; every episode has a still.
   */
  spoilers?: boolean;
  /**
   * The server speaks the settings contract and nothing else is stored, so the subtitle
   * appearance is the default (large, white, box). Writes to `playback.subtitle_appearance` are
   * recorded with their body.
   */
  subtitles?: boolean;
  /**
   * The server speaks the settings contract (nothing stored for the card overlays, the server-wide
   * defaults apply) and its titles carry what the badges show: "First Title" (m1) is a watched
   * 1080p Dolby Vision BluRay with EAC3 audio, "A Show" (s1) is a started series with three
   * episodes left, every movie of the Browse view has a resolution, and "Second Title" (m2) and
   * "Third Title" (m3) on Home have the full set.
   */
  badges?: boolean;
  /**
   * The server speaks the settings contract and the profile's text is extra large and bolder, its
   * contrast high.
   */
  largeText?: boolean;
  /** The exceptions to the metadata language the profile holds from the start. */
  languageExceptions?: Record<string, string>;
  /** By a library's id, what it holds of its own from the start. */
  libraryLanguages?: Record<string, Record<string, unknown>>;
}

export const settingsArea: Area = (options, { profileSettings }) => {
  // The values this TV holds of its own (written at `profile_device`). The device's value outranks
  // the profile's, except for `ui.title_art`, where the profile's wins.
  const deviceSettings = new Map<string, unknown>();
  // The values each library holds of its own, which are in no answer but that to a read at its scope.
  const librarySettings = new Map(
    Object.entries(options.libraryLanguages ?? {}).map(([id, values]) => [
      id,
      new Map(Object.entries(values)),
    ]),
  );
  if (options.languageExceptions) {
    profileSettings.set('catalog.metadata_language_overrides', options.languageExceptions);
  }
  const libraryLayer = (params: URLSearchParams) => {
    const id = params.get('library_id')!;
    if (!librarySettings.has(id)) librarySettings.set(id, new Map());
    return librarySettings.get(id)!;
  };
  if (options.largeText) {
    profileSettings.set('ui.text_scale', 'x-large');
    profileSettings.set('ui.text_weight', 'strong');
    profileSettings.set('ui.high_contrast', true);
  }
  const settingLayer = (key: string) =>
    key === 'ui.title_art'
      ? ([profileSettings, deviceSettings] as const)
      : ([deviceSettings, profileSettings] as const);
  /** The layer whose value is in effect, if any holds one. */
  const effectiveLayer = (key: string) => settingLayer(key).find((layer) => layer.has(key));
  const settingsUnknown =
    options.titleArt === undefined &&
    options.spoilers === undefined &&
    options.themeMusic === undefined &&
    options.subtitles === undefined &&
    options.buffering === undefined &&
    options.badges === undefined &&
    options.largeText === undefined &&
    options.upNext === undefined &&
    options.homeLibraries === undefined &&
    options.speedTest === undefined;
  return {
    recordedBodies: /^\/api\/v2\/settings\/values\//,
    answer({ method, path, route, params, body, send, sendNothing }) {
      const settingWrite = /^\/api\/v2\/settings\/values\/([^/]+)$/.exec(path);
      if (settingWrite && (method === 'PUT' || method === 'DELETE')) {
        const key = decodeURIComponent(settingWrite[1]!);
        const scope = params.get('scope');
        const layer =
          scope === 'profile'
            ? profileSettings
            : scope === 'profile_device'
              ? deviceSettings
              : scope === 'profile_library'
                ? libraryLayer(params)
                : null;
        if (method === 'DELETE') {
          const stored = layer?.delete(key);
          // As the real server answers it, which the app takes for done.
          if (scope === 'profile_library' && !stored)
            return send(404, { title: 'not found', status: 404 });
          return sendNothing();
        }
        const { value } = JSON.parse(body) as { value: unknown };
        layer?.set(key, value);
        return send(200, { key, scope, value, revision: 1 });
      }
      switch (route) {
        case 'GET /api/v2/settings/contract/capabilities':
          if (settingsUnknown) return send(404, { title: 'not found', status: 404 });
          return send(200, { state: 'available', allowed: true, manifest_revision: 40 });
        case 'GET /api/v2/settings/values': {
          const layer = libraryLayer(params);
          return send(200, {
            items: params.getAll('keys').map((key) => ({
              key,
              scope: params.get('scope'),
              library_id: params.get('library_id'),
              is_set: layer.has(key),
              ...(layer.has(key) ? { value: layer.get(key), revision: 1 } : {}),
            })),
            revision: 40,
          });
        }
        case 'GET /api/v2/settings/values/effective':
          if (settingsUnknown) return send(404, { title: 'not found', status: 404 });
          return send(200, {
            items: params.getAll('keys').map((key) => ({
              key,
              value: effectiveLayer(key)
                ? effectiveLayer(key)!.get(key)
                : key === 'ui.title_art'
                  ? (options.titleArt ?? true)
                  : key.startsWith('catalog.hide_unwatched')
                    ? (options.spoilers ?? false)
                    : key === 'playback.auto_play_next'
                      ? options.upNext !== undefined && options.upNext.autoPlay !== false
                      : key === 'ui.next_up_mode'
                        ? 'combined'
                        : key === 'ui.disabled_library_ids' || key === 'ui.library_order'
                          ? null
                          : key === 'playback.next_up_enabled'
                            ? true
                            : key === 'playback.next_up_prompt_seconds'
                              ? 30
                              : key === 'ui.theme_music_enabled'
                                ? (options.themeMusic ?? false)
                                : key === 'playback.buffering_quality_mode'
                                  ? (options.buffering ?? 'always')
                                  : /^ui\.(custom_)?card_overlays/.test(key) ||
                                      key === 'ui.app_language'
                                    ? null
                                    : key.startsWith('ui.text_')
                                      ? 'default'
                                      : false,
              source: !effectiveLayer(key)
                ? 'default'
                : effectiveLayer(key) === profileSettings
                  ? 'profile'
                  : 'profile_device',
              definition_revision: 1,
            })),
            revision: 40,
          });
        case 'GET /api/v2/capabilities/ratings':
          if (settingsUnknown) return send(404, { title: 'not found', status: 404 });
          return send(200, {
            state: 'available',
            allowed: true,
            revision: 'r1',
            sources: [
              { source: 'imdb', name: 'IMDb' },
              { source: 'tmdb', name: 'TMDB' },
              { source: 'rt_critic', name: 'RT' },
            ],
          });
        case 'GET /api/v2/settings/overlay-config':
          if (settingsUnknown) return send(404, { title: 'not found', status: 404 });
          return send(200, {
            enabled: true,
            // The pill preset prefers glyphs, and no item says otherwise. In large text the corners
            // of the foot and the edges have their badges too.
            defaults: JSON.stringify({
              version: 2,
              preset: 'pill',
              order: [],
              items: options.largeText
                ? Object.fromEntries(
                    [
                      'content_rating',
                      'rating_imdb',
                      'rating_tmdb',
                      'rating_rt',
                      'show_status',
                    ].map((id) => [id, { enabled: true }]),
                  )
                : {},
            }),
            custom_overlays: options.badges
              ? [
                  {
                    id: 'custom:top-250',
                    name: 'IMDb Top 250',
                    description: 'Die 250 am besten bewerteten Filme.',
                    label: 'Top 250',
                    label_mode: 'rank',
                    default_enabled: false,
                    default_position: 'right-edge',
                    default_accent: '#f5c518',
                    sort_order: 1,
                  },
                  {
                    id: 'custom:oscars',
                    name: 'Oscars',
                    label: 'Oscar',
                    label_mode: 'static',
                    default_enabled: false,
                    default_position: 'bottom-right',
                    sort_order: 2,
                  },
                ]
              : [],
            image_uploads_available: false,
            images: [],
            quick_actions_default: 'both',
            quick_actions_enabled: false,
          });
        default:
          return false;
      }
    },
  };
};
