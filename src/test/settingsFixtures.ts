// An MSW harness for the settings contract, typed against the generated schema: the capability
// document and the effective values of the keys the app reads.
import { HttpResponse, http } from 'msw';
import type { SetupServer } from 'msw/node';
import type { components } from '../api/generated/schema';
import { BUFFERING_FEATURE } from '../playback/session/bufferingQuality';
import { BASE_URL } from './apiFixtures';
import { library } from './flowFixtures';
import { noTVEndpoint } from './liveShellFixtures';

type S = components['schemas'];

/** The contract defaults of the keys the app reads (what a server answers when nothing is stored). */
const SERVER_DEFAULTS: Record<string, unknown> = {
  'tv.live_buffer_seconds': 0,
  'ui.app_language': null,
  'ui.title_art': true,
  'ui.text_scale': 'default',
  'ui.text_weight': 'default',
  'ui.high_contrast': false,
  'ui.time_format': 'auto',
  'ui.date_format': 'auto',
  'ui.card_overlays': null,
  'ui.card_overlays_enabled': null,
  'ui.custom_card_overlays': null,
  'ui.next_up_mode': 'combined',
  'ui.next_up_new_releases_first': false,
  'home.hide_watched_items': false,
  'ui.disabled_library_ids': null,
  'ui.library_order': null,
  'catalog.metadata_language': null,
  'catalog.metadata_language_overrides': {},
  'catalog.hide_unwatched_episode_images': false,
  'catalog.hide_unwatched_episode_overviews': false,
  'ui.theme_music_enabled': false,
  'ui.theme_music_loop': false,
  'playback.auto_skip_intro': false,
  'playback.intro_skip_mode': 'ask',
  'playback.audio_language': null,
  'playback.auto_skip_recap': false,
  'playback.auto_skip_credits': false,
  'playback.auto_play_next': true,
  'playback.show_marker_confidence': false,
  'playback.show_marker_source': false,
  'playback.next_up_enabled': true,
  'playback.next_up_prompt_seconds': 30,
  'playback.preferred_quality': 'auto',
  'playback.max_bitrate_kbps': null,
  'playback.buffering_quality_mode': 'always',
  'playback.subtitle_appearance': {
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
  },
  'playback.subtitle_mode': 'auto',
  'playback.subtitle_language': null,
  'playback.show_forced_subtitles': true,
  'player.video_skip_back_seconds': 10,
  'player.video_skip_forward_seconds': 30,
  'player.subtitle_sync_ms': 0,
};

export interface SettingsServe {
  /** The server's manifest revision; every key introduced later is unknown to it (a 422). */
  manifestRevision?: number;
  /** Introduced-in revision per key, as the server's manifest has them. */
  introducedIn?: Record<string, number>;
  /**
   * Overrides of the capability document, `missing` for a 404 (no settings contract), `fail` for a
   * 500, or `unavailable` for a 503 (a server that is restarting).
   */
  capabilities?: Partial<S['SettingsContractCapabilities']> | 'missing' | 'fail' | 'unavailable';
  /** The stored values of the profile (any key; the rest answer the contract default). */
  values?: Record<string, unknown>;
  /** The languages the server suggests per key (`suggested_values` of the effective answer). */
  suggested?: Record<string, string[]>;
  /** The scope a stored key's value comes from (`profile` for a stored key without an entry here). */
  sources?: Record<string, string>;
  /** The server's own defaults for these keys, instead of the contract's (an administrator changed them). */
  defaults?: Record<string, unknown>;
  /** `fail` answers the effective read with a 500. */
  effective?: 'fail';
  /** The reads wait for this before answering, to look at the state while they are in flight. */
  gate?: Promise<void>;
  /** Only the effective values wait for this (the capabilities and the overlay defaults answer at once). */
  effectiveGate?: Promise<void> | (() => Promise<void> | undefined);
  /** Only the overlay defaults wait for this (the profile's settings answer at once). */
  overlayGate?: Promise<void>;
  /** The server-wide card overlay defaults, or `fail` for a 500. */
  overlayConfig?: Partial<S['OverlayConfig']> | 'fail';
}

/** The three libraries a server answers with unless a test names its own. */
export const DEFAULT_LIBRARIES: S['UserLibrary'][] = [
  library({ id: '1', name: 'Movies', type: 'movies', sort_order: 1 }),
  library({ id: '2', name: 'More Movies', type: 'movies', sort_order: 2 }),
  library({ id: '3', name: 'Shows', type: 'series', sort_order: 3 }),
];

export interface SettingsCalls {
  capabilities: Request[];
  effective: Request[];
  overlayConfig: Request[];
}

const INTRODUCED_IN: Record<string, number> = {
  'tv.live_buffer_seconds': 39,
  'ui.app_language': 28,
  'ui.title_art': 16,
  'ui.text_scale': 1,
  'ui.text_weight': 1,
  'ui.high_contrast': 1,
  'ui.time_format': 1,
  'ui.date_format': 1,
  'ui.card_overlays': 1,
  'ui.card_overlays_enabled': 8,
  'ui.custom_card_overlays': 38,
  'ui.next_up_mode': 1,
  'ui.next_up_new_releases_first': 18,
  'home.hide_watched_items': 12,
  'ui.disabled_library_ids': 1,
  'ui.library_order': 1,
  'catalog.metadata_language': 1,
  'catalog.metadata_language_overrides': 3,
  'catalog.hide_unwatched_episode_images': 17,
  'catalog.hide_unwatched_episode_overviews': 17,
  'ui.theme_music_enabled': 11,
  'ui.theme_music_loop': 11,
  'playback.auto_skip_intro': 1,
  'playback.intro_skip_mode': 7,
  'playback.audio_language': 1,
  'playback.auto_skip_recap': 1,
  'playback.auto_skip_credits': 1,
  'playback.auto_play_next': 1,
  'playback.show_marker_confidence': 24,
  'playback.show_marker_source': 24,
  'playback.next_up_enabled': 33,
  'playback.next_up_prompt_seconds': 1,
  'playback.preferred_quality': 1,
  'playback.max_bitrate_kbps': 1,
  'playback.buffering_quality_mode': 23,
  'playback.subtitle_appearance': 1,
  'playback.subtitle_mode': 1,
  'playback.subtitle_language': 1,
  'playback.show_forced_subtitles': 1,
  'player.video_skip_back_seconds': 9,
  'player.video_skip_forward_seconds': 9,
  'player.subtitle_sync_ms': 1,
};

/** Registers the two settings reads; the returned object records the requests. */
export function serveSettings(server: SetupServer, options: SettingsServe = {}): SettingsCalls {
  const calls: SettingsCalls = { capabilities: [], effective: [], overlayConfig: [] };
  const revision = options.manifestRevision ?? 40;
  const introduced = options.introducedIn ?? INTRODUCED_IN;
  server.use(
    noTVEndpoint(),
    http.get(`${BASE_URL}/api/v2/settings/contract/capabilities`, async ({ request }) => {
      calls.capabilities.push(request.clone());
      await options.gate;
      if (options.capabilities === 'missing') return new HttpResponse(null, { status: 404 });
      if (options.capabilities === 'fail') return new HttpResponse(null, { status: 500 });
      if (options.capabilities === 'unavailable') return new HttpResponse(null, { status: 503 });
      const document: S['SettingsContractCapabilities'] = {
        api_version: 1,
        client_families: ['tv', 'web'],
        contract_etag: '"etag"',
        definition_count: 40,
        manifest_revision: revision,
        revision: 'r1',
        scopes: ['account', 'profile'],
        state: 'available',
        allowed: true,
        supports_atomic_shortcuts: true,
        supports_batched_effective: true,
        supports_device_rename: true,
        supports_idempotent_writes: true,
        supports_overlay_images: false,
        ...options.capabilities,
      };
      return HttpResponse.json(document);
    }),
    http.get(`${BASE_URL}/api/v2/settings/overlay-config`, async ({ request }) => {
      calls.overlayConfig.push(request.clone());
      await options.gate;
      await options.overlayGate;
      if (options.overlayConfig === 'fail') return new HttpResponse(null, { status: 500 });
      const document: S['OverlayConfig'] = {
        enabled: true,
        image_uploads_available: false,
        images: [],
        quick_actions_default: 'both',
        quick_actions_enabled: false,
        ...options.overlayConfig,
      };
      return HttpResponse.json(document);
    }),
    // Nothing is stored at a scope of its own (a library's).
    http.get(`${BASE_URL}/api/v2/settings/values`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      const body: S['SettingValueCollection'] = {
        items: params
          .getAll('keys')
          .map((key) => ({ key, scope: params.get('scope')!, is_set: false })),
        revision,
      };
      return HttpResponse.json(body);
    }),
    http.get(`${BASE_URL}/api/v2/settings/values/effective`, async ({ request }) => {
      calls.effective.push(request.clone());
      await options.gate;
      await (typeof options.effectiveGate === 'function'
        ? options.effectiveGate()
        : options.effectiveGate);
      if (options.effective === 'fail') return new HttpResponse(null, { status: 500 });
      const keys = new URL(request.url).searchParams.getAll('keys');
      // One key the manifest does not know fails the whole read, as on the real server.
      if (keys.some((key) => (introduced[key] ?? Infinity) > revision)) {
        return HttpResponse.json(
          { type: 'about:blank', title: 'Unprocessable Entity', status: 422 },
          { status: 422 },
        );
      }
      const body: S['EffectiveSettingCollection'] = {
        items: keys.map((key) => {
          const stored = options.values !== undefined && key in options.values;
          return {
            key,
            value: stored
              ? options.values![key]
              : options.defaults && key in options.defaults
                ? options.defaults[key]
                : SERVER_DEFAULTS[key],
            source: stored ? (options.sources?.[key] ?? 'profile') : 'default',
            definition_revision: 1,
            ...(options.suggested?.[key] ? { suggested_values: options.suggested[key] } : {}),
          };
        }),
        revision,
      };
      return HttpResponse.json(body);
    }),
  );
  return calls;
}

export interface LibraryListServe {
  /** The libraries in the server's order (`DEFAULT_LIBRARIES` when omitted), or `fail` for a 500. */
  libraries?: S['UserLibrary'][] | 'fail';
  /**
   * The read waits for this before it answers, to look at the state while it loads. A function is
   * asked at every request, so a test can hold back a later answer only.
   */
  gate?: Promise<void> | (() => Promise<void> | undefined);
}

export interface LibraryListCalls {
  /** The requests, to see the query they asked with. */
  requests: Request[];
  /** The list the next reads answer with, or `fail`; a test may change it between presses. */
  libraries: S['UserLibrary'][] | 'fail';
}

/**
 * Registers the library list the settings read (`include_hidden`), which never leaves a hidden
 * library out of its answer: it is the settings that ask for the hidden ones too.
 */
export function serveLibraryList(
  server: SetupServer,
  options: LibraryListServe = {},
): LibraryListCalls {
  const calls: LibraryListCalls = {
    requests: [],
    libraries: options.libraries ?? DEFAULT_LIBRARIES,
  };
  server.use(
    http.get(`${BASE_URL}/api/v2/user/libraries`, async ({ request }) => {
      calls.requests.push(request.clone());
      await (typeof options.gate === 'function' ? options.gate() : options.gate);
      if (calls.libraries === 'fail') return new HttpResponse(null, { status: 500 });
      return HttpResponse.json({ items: calls.libraries });
    }),
  );
  return calls;
}

export interface SettingWrites {
  /** `library` only for a write at a library. */
  puts: { key: string; scope: string | null; library?: string; value: unknown }[];
  deletes: { key: string; scope: string | null; library?: string }[];
  /** The status the writes answer with (a PUT answers its stored value on 200). */
  putStatus: number;
  deleteStatus: number;
  /** A write waits for this before it answers, to look at the state while it runs. */
  putGate?: Promise<void>;
}

/**
 * Registers the settings writes and records them. A successful PUT at the profile scope lands in
 * `stored` (the object given to `serveSettings`), so the read after it answers what a server would;
 * a delete removes the key from it.
 */
export function serveSettingWrites(
  server: SetupServer,
  stored: Record<string, unknown>,
): SettingWrites {
  const writes: SettingWrites = { puts: [], deletes: [], putStatus: 200, deleteStatus: 204 };
  server.use(
    http.put(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request, params }) => {
      const body = (await request.json()) as { value: unknown };
      const scope = new URL(request.url).searchParams.get('scope');
      writes.puts.push({ key: String(params.key), scope, value: body.value });
      await writes.putGate;
      if (writes.putStatus !== 200) return new HttpResponse(null, { status: writes.putStatus });
      if (scope === 'profile') stored[String(params.key)] = body.value;
      const answer: S['SettingValue'] = {
        key: String(params.key),
        scope: 'profile',
        value: body.value,
        revision: 1,
      };
      return HttpResponse.json(answer);
    }),
    http.delete(`${BASE_URL}/api/v2/settings/values/:key`, ({ request, params }) => {
      const scope = new URL(request.url).searchParams.get('scope');
      writes.deletes.push({ key: String(params.key), scope });
      // Only the profile's own value is `stored`: a delete at this TV's scope leaves it standing.
      if (writes.deleteStatus === 204 && scope === 'profile') delete stored[String(params.key)];
      return new HttpResponse(null, { status: writes.deleteStatus });
    }),
  );
  return writes;
}

export interface LayeredSettingWrites extends SettingWrites {
  /** Every write in the order the server saw it, as "PUT profile_device" or "DELETE profile". */
  order: string[];
  /** A delete waits for this before it answers, to look at the state while it runs. */
  deleteGate?: Promise<void>;
  /** The key whose delete alone is refused (403), for a sequence that fails halfway. */
  failingDelete?: string;
}

/** The key whose profile value outranks this TV's own one; for every other key the TV's wins. */
const PROFILE_OUTRANKS_DEVICE = 'ui.title_art';

/**
 * Serves the settings with a profile layer and a device layer, so a write at either scope shows in
 * the next read the way the server answers it: the effective value is the outranking layer's, and
 * its source says which. A delete of a layer that holds nothing answers 404, as the server does.
 * `layers`, and `libraries` with what each library holds of its own, are the live state; a test may
 * change them between presses.
 */
export function serveLayeredSettings(
  server: SetupServer,
  initial: {
    profile?: Record<string, unknown>;
    device?: Record<string, unknown>;
    /** What the libraries hold of their own, by library id. */
    libraries?: Record<string, Record<string, unknown>>;
    serve?: SettingsServe;
  } = {},
) {
  const layers = { profile: { ...initial.profile }, device: { ...initial.device } };
  const libraries = { ...initial.libraries };
  /** The reads of a library's own values; `fail` answers the next ones with a 500. */
  const libraryReads: { requests: URLSearchParams[]; fail: boolean; gate?: Promise<void> } = {
    requests: [],
    fail: false,
  };
  const values: Record<string, unknown> = {};
  const sources: Record<string, string> = {};
  // Read live by the effective answer, so it is refreshed after every write.
  const sync = () => {
    for (const key of Object.keys(values)) delete values[key];
    for (const key of Object.keys(sources)) delete sources[key];
    const keys = new Set([...Object.keys(layers.profile), ...Object.keys(layers.device)]);
    for (const key of keys) {
      const order =
        key === PROFILE_OUTRANKS_DEVICE
          ? (['profile', 'device'] as const)
          : (['device', 'profile'] as const);
      const layer = order.find((name) => key in layers[name]);
      if (!layer) continue;
      values[key] = layers[layer][key];
      sources[key] = layer === 'profile' ? 'profile' : 'profile_device';
    }
  };
  sync();
  const calls = serveSettings(server, { ...initial.serve, values, sources });
  const writes: LayeredSettingWrites = {
    puts: [],
    deletes: [],
    order: [],
    putStatus: 200,
    deleteStatus: 204,
  };
  const layerOf = (params: URLSearchParams) => {
    const scope = params.get('scope');
    if (scope === 'profile_library') return (libraries[params.get('library_id')!] ??= {});
    return scope === 'profile_device' ? layers.device : layers.profile;
  };
  server.use(
    http.get(`${BASE_URL}/api/v2/settings/values`, async ({ request }) => {
      const params = new URL(request.url).searchParams;
      libraryReads.requests.push(params);
      await libraryReads.gate;
      if (libraryReads.fail) return new HttpResponse(null, { status: 500 });
      const layer = layerOf(params);
      const body: S['SettingValueCollection'] = {
        items: params.getAll('keys').map((key) => ({
          key,
          scope: params.get('scope')!,
          is_set: key in layer,
          ...(key in layer ? { value: layer[key] } : {}),
        })),
        revision: 40,
      };
      return HttpResponse.json(body);
    }),
    http.put(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request, params }) => {
      const body = (await request.json()) as { value: unknown };
      const query = new URL(request.url).searchParams;
      const scope = query.get('scope');
      const library = query.get('library_id') ?? undefined;
      writes.puts.push({ key: String(params.key), scope, library, value: body.value });
      writes.order.push(`PUT ${scope}`);
      await writes.putGate;
      if (writes.putStatus !== 200) return new HttpResponse(null, { status: writes.putStatus });
      layerOf(query)[String(params.key)] = body.value;
      sync();
      const answer: S['SettingValue'] = {
        key: String(params.key),
        scope: scope!,
        value: body.value,
        revision: 1,
      };
      return HttpResponse.json(answer);
    }),
    http.delete(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request, params }) => {
      const query = new URL(request.url).searchParams;
      const scope = query.get('scope');
      const key = String(params.key);
      writes.deletes.push({ key, scope, library: query.get('library_id') ?? undefined });
      writes.order.push(`DELETE ${scope}`);
      await writes.deleteGate;
      if (writes.failingDelete === key) return new HttpResponse(null, { status: 403 });
      if (writes.deleteStatus !== 204)
        return new HttpResponse(null, { status: writes.deleteStatus });
      const layer = layerOf(query);
      if (!(key in layer)) return new HttpResponse(null, { status: 404 });
      delete layer[key];
      sync();
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return { calls, writes, layers, libraries, libraryReads, sync };
}

export interface LearnedLimitServe {
  /** The playback features the server offers; `buffering_quality_v1` unless given. */
  features?: string[];
  /** The limit the connection answers with; null (none) unless given. A successful reset clears it. */
  limit?: { kbps: number; observed_at: string } | null;
  /** What else the connection answers with (the probe, the playback sample, the auto budget). */
  extras?: Pick<S['PlaybackConnection'], 'probe' | 'playback_sample' | 'auto_budget_kbps'>;
  /** `fail` answers the read with a 500. */
  capabilities?: 'fail';
  /** The capabilities read waits for this before it answers. */
  capabilitiesGate?: Promise<void>;
  connection?: 'fail';
  /** The connection read waits for this before it answers, to look at the state while it is pending. */
  connectionGate?: Promise<void>;
  /** The status the reset answers with. */
  resetStatus?: number;
  /** The reset waits for this before it answers, to look at the state while it runs. */
  resetGate?: Promise<void>;
}

export interface LearnedLimitCalls {
  capabilities: Request[];
  connection: Request[];
  resets: Request[];
  /** What the next resets answer with; a test may change both between presses. */
  resetStatus: number;
  resetGate?: Promise<void>;
  /** The limit the connection answers with now (a successful reset clears it). */
  limit: { kbps: number; observed_at: string } | null;
  /** The rest of the connection answer now; a test may change it between reads. */
  extras: NonNullable<LearnedLimitServe['extras']>;
  /** The reads answer with a 500 while these are set. */
  failCapabilities: boolean;
  /** The connection reads wait for this before they answer. */
  connectionGate?: Promise<void>;
  failConnection: boolean;
}

/** Registers the playback endpoints behind the learned-limit row and records the requests. */
export function serveLearnedLimit(
  server: SetupServer,
  options: LearnedLimitServe = {},
): LearnedLimitCalls {
  const calls: LearnedLimitCalls = {
    capabilities: [],
    connection: [],
    resets: [],
    resetStatus: options.resetStatus ?? 204,
    resetGate: options.resetGate,
    limit: options.limit ?? null,
    extras: options.extras ?? {},
    failCapabilities: options.capabilities === 'fail',
    failConnection: options.connection === 'fail',
    connectionGate: options.connectionGate,
  };
  server.use(
    http.get(`${BASE_URL}/api/v2/playback/capabilities`, async ({ request }) => {
      calls.capabilities.push(request.clone());
      await options.capabilitiesGate;
      if (calls.failCapabilities) return new HttpResponse(null, { status: 500 });
      const document: S['PlaybackCapabilities'] = {
        allowed: true,
        deliveries: ['original_http'],
        features: options.features ?? ['playback_plan_v3', BUFFERING_FEATURE],
        installation_id: '1',
        protocol_versions: [3],
        revision: 'rev-1',
        state: 'available',
      };
      return HttpResponse.json(document);
    }),
    http.get(`${BASE_URL}/api/v2/playback/connection`, async ({ request }) => {
      calls.connection.push(request.clone());
      await calls.connectionGate;
      if (calls.failConnection) return new HttpResponse(null, { status: 500 });
      const document: S['PlaybackConnection'] = {
        connection: 'c1',
        learned_limit: calls.limit && { ...calls.limit, expires_at: '2099-01-01T00:00:00.000Z' },
        ...calls.extras,
      };
      return HttpResponse.json(document);
    }),
    http.delete(`${BASE_URL}/api/v2/playback/connection/learned-limit`, async ({ request }) => {
      calls.resets.push(request.clone());
      await calls.resetGate;
      if (calls.resetStatus === 204) calls.limit = null;
      return new HttpResponse(null, { status: calls.resetStatus });
    }),
  );
  return calls;
}

export interface SpeedResultsServe {
  /** The status the results answer with (204 unless given). */
  status?: number;
  /** The results wait for this before they answer. */
  gate?: Promise<void>;
}

export interface SpeedResultsCalls {
  /** The stored results, as the server received them. */
  bodies: S['PlaybackProbeResultsInputBody'][];
  requests: Request[];
  /** What the next results answer with; a test may change it between presses. */
  status: number;
}

/** Registers the endpoint that stores a speed test result and records what it received. */
export function serveSpeedResults(
  server: SetupServer,
  options: SpeedResultsServe = {},
): SpeedResultsCalls {
  const calls: SpeedResultsCalls = { bodies: [], requests: [], status: options.status ?? 204 };
  server.use(
    http.post(`${BASE_URL}/api/v2/playback/bandwidth-probe/results`, async ({ request }) => {
      calls.requests.push(request.clone());
      calls.bodies.push((await request.json()) as S['PlaybackProbeResultsInputBody']);
      await options.gate;
      return new HttpResponse(null, { status: calls.status });
    }),
  );
  return calls;
}
