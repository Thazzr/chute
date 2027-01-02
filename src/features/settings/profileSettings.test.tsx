import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HttpResponse, http } from 'msw';
import { Session } from '../../api/session';
import { getPlatform, setPlatformForTests } from '../../platform';
import { account, BASE_URL } from '../../test/apiFixtures';
import { memoryStorage, newQueryClient, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import {
  DEFAULT_SUBTITLE_APPEARANCE,
  defaultSettings,
  hasDeviceScope,
  keysKnownAt,
  PROFILE_SETTINGS,
  ProfileSettingsSync,
  SHAPES_CACHED_READS,
  settingValuesFrom,
  useProfileSetting,
  useProfileSettings,
  useResetProfileDeviceSetting,
  useRereadEffectiveSettings,
  useResetProfileSettingAt,
  useServerKnowsSetting,
  useSetProfileSettingAt,
} from './profileSettings';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  setPlatformForTests(null);
});
afterAll(() => server.close());

function sessionOf(profileId: string | null = 'p1'): Session {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: profileId ?? undefined,
  });
  return session;
}

/** Shows what one consumer gets: the value of the title-art key and whether it is known. */
function Consumer({ name = 'consumer' }: { name?: string }) {
  const { value, known } = useProfileSetting('ui.title_art');
  return (
    <div data-testid={name}>
      {String(value)}|{known ? 'known' : 'unknown'}
    </div>
  );
}

function AllValues() {
  const { values, known } = useProfileSettings();
  return <div data-testid="all">{known ? JSON.stringify(values) : 'unknown'}</div>;
}

/** Shows whether the values are the server's own answer. */
function Answered() {
  const { answered } = useProfileSettings();
  return <div data-testid="answered">{answered ? 'answered: yes' : 'answered: no'}</div>;
}

const shows = (name: string, text: string) =>
  waitFor(() => expect(screen.getByTestId(name)).toHaveTextContent(text));

describe('ui.time_format', () => {
  const timeFormat = () => JSON.parse(screen.getByTestId('all').textContent!)['ui.time_format'];

  it('is introduced at manifest revision 1 and is a closed set with default auto', () => {
    expect(keysKnownAt(0)).not.toContain('ui.time_format');
    expect(keysKnownAt(1)).toContain('ui.time_format');
    expect(PROFILE_SETTINGS['ui.time_format'].default).toBe('auto');
    for (const value of ['auto', '12h', '24h']) {
      expect(PROFILE_SETTINGS['ui.time_format'].parse(value)).toBe(value);
    }
    expect(PROFILE_SETTINGS['ui.time_format'].parse('36h')).toBeUndefined();
    expect(PROFILE_SETTINGS['ui.time_format'].parse(12)).toBeUndefined();
  });

  it.each(['12h', '24h', 'auto'])('reads a stored %s as it is', async (stored) => {
    serveSettings(server, { values: { 'ui.time_format': stored } });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await waitFor(() => expect(timeFormat()).toBe(stored));
  });

  it('falls back to auto for a stored value outside the set', async () => {
    serveSettings(server, { values: { 'ui.time_format': '36h' } });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await shows('all', '"ui.time_format":"auto"');
  });

  it('reads auto when the answer has no such key, and when the read fails', async () => {
    serveSettings(server, {});
    server.use(
      http.get(`${BASE_URL}/api/v2/settings/values/effective`, () =>
        HttpResponse.json({ items: [], revision: 40 }),
      ),
    );
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await shows('all', '"ui.time_format":"auto"');
    cleanup();
    serveSettings(server, { effective: 'fail' });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await shows('all', '"ui.time_format":"auto"');
  });
});

describe('the card overlay settings', () => {
  const document = { version: 2, items: { year: { enabled: true } } };

  it('are asked for from their revisions on (the document 1, the switch 8) and default to no preference', () => {
    expect(keysKnownAt(0)).not.toContain('ui.card_overlays');
    expect(keysKnownAt(1)).toContain('ui.card_overlays');
    expect(keysKnownAt(7)).not.toContain('ui.card_overlays_enabled');
    expect(keysKnownAt(8)).toContain('ui.card_overlays_enabled');
    for (const key of ['ui.card_overlays', 'ui.card_overlays_enabled'] as const) {
      expect(PROFILE_SETTINGS[key].default).toBeNull();
    }
  });

  it('reads the stored document and the switch, and null for anything unusable', () => {
    const values = settingValuesFrom([
      { key: 'ui.card_overlays', value: document },
      { key: 'ui.card_overlays_enabled', value: false },
    ]);
    expect(values['ui.card_overlays']!.items.year).toEqual({
      enabled: true,
      position: 'bottom-left',
    });
    expect(values['ui.card_overlays_enabled']).toBe(false);

    const unusable = settingValuesFrom([
      { key: 'ui.card_overlays', value: 'garbage' },
      { key: 'ui.card_overlays_enabled', value: 'yes' },
    ]);
    expect(unusable['ui.card_overlays']).toBeNull();
    expect(unusable['ui.card_overlays_enabled']).toBeNull();
  });
});

describe('marker provenance settings', () => {
  it('are off while the server holds nothing for them', () => {
    const values = settingValuesFrom([]);
    expect(values['playback.show_marker_confidence']).toBe(false);
    expect(values['playback.show_marker_source']).toBe(false);
  });
});

describe('ui.date_format', () => {
  const dateFormat = () => JSON.parse(screen.getByTestId('all').textContent!)['ui.date_format'];

  it('is introduced at manifest revision 1 and is a closed set with default auto', () => {
    expect(keysKnownAt(0)).not.toContain('ui.date_format');
    expect(keysKnownAt(1)).toContain('ui.date_format');
    expect(PROFILE_SETTINGS['ui.date_format'].default).toBe('auto');
    for (const value of ['auto', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD']) {
      expect(PROFILE_SETTINGS['ui.date_format'].parse(value)).toBe(value);
    }
    expect(PROFILE_SETTINGS['ui.date_format'].parse('YYYY/MM/DD')).toBeUndefined();
    expect(PROFILE_SETTINGS['ui.date_format'].parse(1)).toBeUndefined();
  });

  it('is a profile key only: this TV cannot hold its own value', () => {
    expect(hasDeviceScope('ui.date_format')).toBe(false);
  });

  it('reads a stored YYYY-MM-DD as it is, and auto for a value outside the set', async () => {
    serveSettings(server, { values: { 'ui.date_format': 'YYYY-MM-DD' } });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await waitFor(() => expect(dateFormat()).toBe('YYYY-MM-DD'));
    cleanup();
    serveSettings(server, { values: { 'ui.date_format': 'D.M.YYYY' } });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await shows('all', '"ui.date_format":"auto"');
  });
});

describe('keysKnownAt', () => {
  it('lists only the keys a manifest revision knows', () => {
    expect(keysKnownAt(0)).toEqual(['playback.auto_skip_intro']);
    expect(keysKnownAt(10)).toContain('playback.intro_skip_mode');
    expect(keysKnownAt(10)).not.toContain('ui.theme_music_enabled');
    expect(keysKnownAt(10)).not.toContain('ui.title_art');
    expect(keysKnownAt(11)).toContain('ui.theme_music_enabled');
    expect(keysKnownAt(16)).toContain('ui.title_art');
    expect(keysKnownAt(16)).not.toContain('catalog.hide_unwatched_episode_images');
    expect(keysKnownAt(17)).toContain('catalog.hide_unwatched_episode_images');
    expect(keysKnownAt(23)).not.toContain('playback.show_marker_source');
    expect(keysKnownAt(24)).toContain('playback.show_marker_confidence');
    expect(keysKnownAt(24)).toContain('playback.show_marker_source');
    expect(keysKnownAt(11)).not.toContain('home.hide_watched_items');
    expect(keysKnownAt(12)).toContain('home.hide_watched_items');
    expect(keysKnownAt(17)).not.toContain('ui.next_up_new_releases_first');
    expect(keysKnownAt(18)).toContain('ui.next_up_new_releases_first');
    expect(keysKnownAt(1)).toContain('ui.next_up_mode');
    expect(keysKnownAt(1)).toContain('ui.disabled_library_ids');
    expect(keysKnownAt(1)).toContain('ui.library_order');
    expect(keysKnownAt(38)).not.toContain('tv.live_buffer_seconds');
    expect(keysKnownAt(39)).toContain('tv.live_buffer_seconds');
  });

  it('gates the player keys by their revisions and swaps the intro key at revision 7', () => {
    const at6 = keysKnownAt(6);
    expect(at6).toContain('playback.auto_skip_intro');
    expect(at6).not.toContain('playback.intro_skip_mode');
    expect(at6).toContain('playback.subtitle_appearance');
    expect(at6).not.toContain('player.video_skip_back_seconds');
    const at7 = keysKnownAt(7);
    expect(at7).toContain('playback.intro_skip_mode');
    expect(at7).not.toContain('playback.auto_skip_intro');
    expect(keysKnownAt(8)).not.toContain('player.video_skip_forward_seconds');
    expect(keysKnownAt(9)).toContain('player.video_skip_forward_seconds');
  });

  it('knows the Show Next Up switch from revision 33 on, as a per-device key that defaults to on', () => {
    expect(keysKnownAt(32)).not.toContain('playback.next_up_enabled');
    expect(keysKnownAt(33)).toContain('playback.next_up_enabled');
    expect(keysKnownAt(1)).toContain('playback.next_up_prompt_seconds');
    expect(defaultSettings()['playback.next_up_enabled']).toBe(true);
    expect(hasDeviceScope('playback.next_up_enabled')).toBe(true);
  });

  it('knows the app language from revision 28 on, unset by default, and lets a device hold its own', () => {
    expect(keysKnownAt(27)).not.toContain('ui.app_language');
    expect(keysKnownAt(28)).toContain('ui.app_language');
    expect(defaultSettings()['ui.app_language']).toBeNull();
    expect(hasDeviceScope('ui.app_language')).toBe(true);
    expect(settingValuesFrom([{ key: 'ui.app_language', value: 'de-AT' }])['ui.app_language']).toBe(
      'de-AT',
    );
    expect(settingValuesFrom([{ key: 'ui.app_language', value: 5 }])['ui.app_language']).toBeNull();
  });

  it('lets a device hold its own value of exactly these keys, which then outrank the profile’s', () => {
    expect(
      Object.keys(PROFILE_SETTINGS)
        .filter((key) => hasDeviceScope(key as never))
        .sort(),
    ).toEqual([
      'playback.audio_language',
      'playback.auto_play_next',
      'playback.auto_skip_credits',
      'playback.auto_skip_recap',
      'playback.buffering_quality_mode',
      'playback.intro_skip_mode',
      'playback.max_bitrate_kbps',
      'playback.next_up_enabled',
      'playback.next_up_prompt_seconds',
      'playback.preferred_quality',
      'playback.show_forced_subtitles',
      'playback.show_marker_confidence',
      'playback.show_marker_source',
      'playback.subtitle_appearance',
      'playback.subtitle_language',
      'playback.subtitle_mode',
      'player.subtitle_sync_ms',
      'tv.live_buffer_seconds',
      'ui.app_language',
      'ui.high_contrast',
      'ui.text_scale',
      'ui.text_weight',
      'ui.theme_music_enabled',
      'ui.theme_music_loop',
    ]);
  });

  it('does not count the title art as a device value: there the profile’s value outranks', () => {
    expect(hasDeviceScope('ui.title_art')).toBe(false);
  });

  it('knows the buffering-quality mode from revision 23 on', () => {
    expect(keysKnownAt(22)).not.toContain('playback.buffering_quality_mode');
    expect(keysKnownAt(23)).toContain('playback.buffering_quality_mode');
  });

  it('asks for the subtitle delay from revision 1 on, and no longer for the dropped sleep timer', () => {
    expect(keysKnownAt(1)).toContain('player.subtitle_sync_ms');
    expect(keysKnownAt(40)).not.toContain('player.sleep_timer_default_minutes');
    expect(Object.keys(PROFILE_SETTINGS)).not.toContain('player.sleep_timer_default_minutes');
    expect(Object.keys(defaultSettings())).not.toContain('player.sleep_timer_default_minutes');
  });

  it('has the contract defaults for every key', () => {
    expect(defaultSettings()).toMatchObject({
      'playback.intro_skip_mode': 'ask',
      'playback.auto_skip_recap': false,
      'playback.auto_skip_credits': false,
      'playback.auto_play_next': true,
      'playback.next_up_enabled': true,
      'playback.next_up_prompt_seconds': 30,
      'playback.preferred_quality': 'auto',
      'playback.max_bitrate_kbps': null,
      'playback.buffering_quality_mode': 'always',
      'player.video_skip_back_seconds': 10,
      'player.video_skip_forward_seconds': 30,
      'player.subtitle_sync_ms': 0,
      'playback.subtitle_appearance': DEFAULT_SUBTITLE_APPEARANCE,
      'playback.subtitle_mode': 'auto',
      'playback.subtitle_language': null,
      'playback.show_forced_subtitles': true,
    });
  });

  it('knows the spoken and the metadata language from revision 1 on, both unset by default', () => {
    for (const key of ['playback.audio_language', 'catalog.metadata_language'] as const) {
      expect(keysKnownAt(1)).toContain(key);
      expect(keysKnownAt(0)).not.toContain(key);
      expect(defaultSettings()[key]).toBeNull();
    }
  });

  it('lets a device hold its own language and subtitle start settings, but not the metadata language', () => {
    for (const key of [
      'playback.audio_language',
      'playback.subtitle_language',
      'playback.subtitle_mode',
      'playback.show_forced_subtitles',
    ] as const) {
      expect(hasDeviceScope(key)).toBe(true);
    }
    expect(hasDeviceScope('catalog.metadata_language')).toBe(false);
  });

  it('knows the subtitle start settings from revision 1 on', () => {
    for (const key of [
      'playback.subtitle_mode',
      'playback.subtitle_language',
      'playback.show_forced_subtitles',
    ]) {
      expect(keysKnownAt(1)).toContain(key);
      expect(keysKnownAt(0)).not.toContain(key);
    }
  });

  it.each([
    ['playback.next_up_prompt_seconds', 45, 45],
    ['playback.next_up_prompt_seconds', 0, 0],
    ['playback.next_up_prompt_seconds', 121, 30],
    ['playback.next_up_prompt_seconds', -1, 30],
    ['playback.next_up_prompt_seconds', 12.5, 30],
    ['playback.next_up_prompt_seconds', '45', 30],
    ['player.subtitle_sync_ms', 10000, 10000],
    ['player.subtitle_sync_ms', -10000, -10000],
    ['player.subtitle_sync_ms', 300, 300],
    ['player.subtitle_sync_ms', 10001, 0],
    ['player.subtitle_sync_ms', -10001, 0],
    ['player.subtitle_sync_ms', 12.5, 0],
    ['player.subtitle_sync_ms', '300', 0],
    ['playback.intro_skip_mode', 'never', 'never'],
    ['playback.intro_skip_mode', 'sometimes', 'ask'],
    ['playback.intro_skip_mode', true, 'ask'],
    ['playback.preferred_quality', '1080p', '1080p'],
    ['playback.preferred_quality', '4k', 'auto'],
    ['playback.max_bitrate_kbps', 100, 100],
    ['playback.max_bitrate_kbps', 200000, 200000],
    ['playback.max_bitrate_kbps', 8000, 8000],
    ['playback.max_bitrate_kbps', 99, null],
    ['playback.max_bitrate_kbps', 200001, null],
    ['playback.max_bitrate_kbps', 8000.5, null],
    ['playback.max_bitrate_kbps', null, null],
    ['playback.max_bitrate_kbps', '8000', null],
    ['playback.max_bitrate_kbps', true, null],
    ['playback.buffering_quality_mode', 'never', 'never'],
    ['playback.buffering_quality_mode', 'ask', 'ask'],
    ['playback.buffering_quality_mode', 'always', 'always'],
    ['playback.buffering_quality_mode', 'sometimes', 'always'],
    ['playback.buffering_quality_mode', 'Never', 'always'],
    ['playback.buffering_quality_mode', 'ask ', 'always'],
    ['playback.buffering_quality_mode', '', 'always'],
    ['playback.buffering_quality_mode', 0, 'always'],
    ['playback.buffering_quality_mode', true, 'always'],
    ['playback.buffering_quality_mode', null, 'always'],
    ['player.video_skip_back_seconds', 15, 15],
    ['player.video_skip_back_seconds', 12, 10],
    ['player.video_skip_forward_seconds', '30', 30],
    ['player.video_skip_forward_seconds', 61, 30],
    ['playback.auto_play_next', false, false],
    ['playback.auto_play_next', 'false', true],
    ['playback.auto_skip_credits', 1, false],
    ['playback.auto_skip_credits', 'true', false],
    ['playback.auto_skip_credits', 0, false],
    ['playback.auto_skip_credits', null, false],
    ['playback.subtitle_mode', 'always', 'always'],
    ['playback.subtitle_mode', 'off', 'off'],
    ['playback.subtitle_mode', 'auto', 'auto'],
    ['playback.subtitle_mode', 'Always', 'auto'],
    ['playback.subtitle_mode', '', 'auto'],
    ['playback.subtitle_mode', null, 'auto'],
    ['playback.subtitle_language', 'de', 'de'],
    ['playback.subtitle_language', 'pt-BR', 'pt-BR'],
    ['playback.subtitle_language', null, null],
    ['playback.subtitle_language', 7, null],
    ['playback.show_forced_subtitles', false, false],
    ['playback.show_forced_subtitles', true, true],
    ['playback.show_forced_subtitles', 'false', true],
    ['playback.show_forced_subtitles', null, true],
    ['playback.audio_language', 'de', 'de'],
    ['playback.audio_language', 'pt-BR', 'pt-BR'],
    ['playback.audio_language', null, null],
    ['playback.audio_language', 7, null],
    ['catalog.metadata_language', 'fr', 'fr'],
    ['catalog.metadata_language', 'x-silo-original', 'x-silo-original'],
    ['catalog.metadata_language', null, null],
    ['catalog.metadata_language', { tag: 'fr' }, null],
  ])('parses %s = %j to %j', (key, raw, expected) => {
    expect(settingValuesFrom([{ key, value: raw }])).toMatchObject({ [key]: expected });
  });

  it('falls back to the deprecated intro boolean when the enum is not answered', () => {
    const mode = (items: { key: string; value: unknown }[]) =>
      settingValuesFrom(items)['playback.intro_skip_mode'];
    expect(mode([{ key: 'playback.auto_skip_intro', value: true }])).toBe('always');
    expect(mode([{ key: 'playback.auto_skip_intro', value: false }])).toBe('ask');
    // A usable enum wins over the boolean.
    expect(
      mode([
        { key: 'playback.auto_skip_intro', value: true },
        { key: 'playback.intro_skip_mode', value: 'never' },
      ]),
    ).toBe('never');
    // An unusable enum lets the boolean speak; an unusable boolean leaves the default.
    expect(
      mode([
        { key: 'playback.auto_skip_intro', value: true },
        { key: 'playback.intro_skip_mode', value: 'bogus' },
      ]),
    ).toBe('always');
    expect(mode([{ key: 'playback.auto_skip_intro', value: 'yes' }])).toBe('ask');
  });

  it('merges a sparse subtitle appearance over the default', () => {
    const merged = settingValuesFrom([
      { key: 'playback.subtitle_appearance', value: { fontSize: 'xxlarge', position: 'top' } },
    ])['playback.subtitle_appearance'];
    expect(merged).toEqual({
      ...DEFAULT_SUBTITLE_APPEARANCE,
      fontSize: 'xxlarge',
      position: 'top',
    });
  });

  it('falls back per field for invalid or unknown subtitle appearance fields', () => {
    const merged = settingValuesFrom([
      {
        key: 'playback.subtitle_appearance',
        value: {
          fontSize: 'huge',
          fontColor: 'red',
          backgroundColor: '#12ab9F',
          backgroundStyle: 'shadow',
          backgroundOpacity: 101,
          textOpacity: 0,
          textOutline: 'yes',
          textOutlineColor: '#fff',
          position: 'lower-third',
          fontFamily: 'Roboto',
          extra: 1,
        },
      },
    ])['playback.subtitle_appearance'];
    expect(merged).toEqual({
      ...DEFAULT_SUBTITLE_APPEARANCE,
      backgroundColor: '#12ab9F',
      backgroundStyle: 'shadow',
      position: 'lower-third',
      fontFamily: 'Roboto',
    });
    expect(merged).not.toHaveProperty('extra');
  });

  it.each([null, 'large', 7, ['x']])('uses the default appearance for the value %j', (raw) => {
    expect(
      settingValuesFrom([{ key: 'playback.subtitle_appearance', value: raw }])[
        'playback.subtitle_appearance'
      ],
    ).toEqual(DEFAULT_SUBTITLE_APPEARANCE);
  });

  it('rejects a font family that is not safe to put into CSS', () => {
    const family = (value: string) =>
      settingValuesFrom([{ key: 'playback.subtitle_appearance', value: { fontFamily: value } }])[
        'playback.subtitle_appearance'
      ].fontFamily;
    expect(family('a;b')).toBe('sans-serif');
    expect(family('')).toBe('sans-serif');
    expect(family('x'.repeat(65))).toBe('sans-serif');
    expect(family('Noto Sans')).toBe('Noto Sans');
  });

  it('settingValuesFrom ignores unknown keys and values of the wrong type', () => {
    const values = settingValuesFrom([
      { key: 'ui.title_art', value: 'no' },
      { key: 'ui.theme_music_loop', value: true },
      { key: 'something.else', value: true },
    ]);
    expect(values['ui.title_art']).toBe(true);
    expect(values['ui.theme_music_loop']).toBe(true);
    expect(Object.keys(values)).not.toContain('something.else');
  });
});

describe('useProfileSetting', () => {
  it('asks once with repeated keys parameters and the TV client family, then answers', async () => {
    const calls = serveSettings(server, { values: { 'ui.title_art': false } });
    renderWithSilo(<Consumer />, { session: sessionOf() });
    await shows('consumer', 'false|known');

    const [capabilities] = calls.capabilities;
    expect(capabilities!.headers.get('X-Silo-Client-Family')).toBe('tv');
    expect(capabilities!.headers.get('X-Profile-Id')).toBe('p1');
    expect(calls.effective).toHaveLength(1);
    const request = calls.effective[0]!;
    expect(request.headers.get('X-Silo-Client-Family')).toBe('tv');
    expect(request.headers.get('X-Silo-Device-Id')).toBeTruthy();
    expect(request.headers.get('X-Profile-Id')).toBe('p1');
    const url = new URL(request.url);
    expect(url.searchParams.getAll('keys')).toEqual(keysKnownAt(40));
    // Repeated, never comma-separated.
    expect(url.search).not.toMatch(/,|%2C/i);
  });

  it('is not known while the read is in flight, and reports the default meanwhile', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    serveSettings(server, { gate, values: { 'ui.title_art': false } });
    renderWithSilo(<Consumer />, { session: sessionOf() });
    expect(screen.getByTestId('consumer')).toHaveTextContent('true|unknown');
    await act(async () => {
      open();
      await Promise.resolve();
    });
    await shows('consumer', 'false|known');
  });

  describe('answered', () => {
    it('is false while the read is in flight and true once the server answered', async () => {
      let open!: () => void;
      const gate = new Promise<void>((resolve) => (open = resolve));
      serveSettings(server, { gate });
      renderWithSilo(<Answered />, { session: sessionOf() });
      expect(screen.getByTestId('answered')).toHaveTextContent('answered: no');
      await act(async () => {
        open();
        await Promise.resolve();
      });
      await shows('answered', 'answered: yes');
    });

    it('stays false after a failed value read, although known is true with the defaults', async () => {
      const calls = serveSettings(server, { effective: 'fail' });
      renderWithSilo(
        <>
          <Answered />
          <Consumer />
        </>,
        { session: sessionOf() },
      );
      await shows('consumer', 'true|known');
      expect(calls.effective).toHaveLength(1);
      expect(screen.getByTestId('answered')).toHaveTextContent('answered: no');
    });

    it('stays false after failed capabilities', async () => {
      const calls = serveSettings(server, { capabilities: 'fail' });
      renderWithSilo(
        <>
          <Answered />
          <Consumer />
        </>,
        { session: sessionOf() },
      );
      await shows('consumer', 'true|known');
      expect(calls.capabilities).toHaveLength(1);
      expect(screen.getByTestId('answered')).toHaveTextContent('answered: no');
    });

    it('is true for a server that answers without knowing the key, and for one that offers no contract', async () => {
      serveSettings(server, { manifestRevision: 27 });
      renderWithSilo(<Answered />, { session: sessionOf() });
      await shows('answered', 'answered: yes');
      cleanup();
      for (const capabilities of [{ allowed: false }, 'missing'] as const) {
        const calls = serveSettings(server, { capabilities });
        renderWithSilo(<Answered />, { session: sessionOf() });
        await shows('answered', 'answered: yes');
        expect(calls.effective).toHaveLength(0);
        cleanup();
      }
    });
  });

  describe('when one more reader is mounted later', () => {
    /** One reader from the start, which notes everything it draws, and one more after a click. */
    function mountReaders(queryClient = newQueryClient()) {
      const drawn: string[] = [];
      function First() {
        const { value, known } = useProfileSetting('ui.title_art');
        const text = `${String(value)}|${known ? 'known' : 'unknown'}`;
        useEffect(() => {
          drawn.push(text);
        }, [text]);
        return <div data-testid="first">{text}</div>;
      }
      function Readers() {
        const [more, setMore] = useState(false);
        return (
          <>
            <First />
            {more ? <Consumer name="later" /> : <button onClick={() => setMore(true)}>more</button>}
          </>
        );
      }
      renderWithSilo(<Readers />, { session: sessionOf(), queryClient });
      return drawn;
    }

    it('asks a server without the contract (404) only once, and stays known', async () => {
      const calls = serveSettings(server, { capabilities: 'missing' });
      const drawn = mountReaders();
      await shows('first', 'true|known');
      fireEvent.click(screen.getByText('more'));
      await shows('later', 'true|known');
      expect(calls.capabilities).toHaveLength(1);
      expect(calls.effective).toHaveLength(0);
      expect(drawn).toEqual(['true|unknown', 'true|known']);
    });

    /** A promise that a test resolves itself, to look at the screen while an answer is held back. */
    function heldBack() {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      return { gate, release: () => act(async () => release()) };
    }

    it.each([
      ['500', 'fail'],
      ['503', 'unavailable'],
    ] as const)(
      'asks again after failed capabilities (%s), and what is on screen stays known until the values are there',
      async (_status, failed) => {
        serveSettings(server, { capabilities: failed });
        const drawn = mountReaders();
        await shows('first', 'true|known');
        const capabilities = heldBack();
        const values = heldBack();
        const calls = serveSettings(server, {
          values: { 'ui.title_art': false },
          gate: capabilities.gate,
          effectiveGate: values.gate,
        });
        fireEvent.click(screen.getByText('more'));
        await waitFor(() => expect(calls.capabilities).toHaveLength(1));
        await shows('later', 'true|unknown');
        expect(screen.getByTestId('first')).toHaveTextContent('true|known');
        await capabilities.release();
        await waitFor(() => expect(calls.effective).toHaveLength(1));
        await shows('later', 'true|unknown');
        expect(screen.getByTestId('first')).toHaveTextContent('true|known');
        await values.release();
        await shows('first', 'false|known');
        await shows('later', 'false|known');
        expect(drawn).toEqual(['true|unknown', 'true|known', 'false|known']);
      },
    );

    it('asks again after a failed value read, and what is on screen stays known while it does', async () => {
      serveSettings(server, { effective: 'fail' });
      const drawn = mountReaders();
      await shows('first', 'true|known');
      const values = heldBack();
      const calls = serveSettings(server, {
        values: { 'ui.title_art': false },
        effectiveGate: values.gate,
      });
      fireEvent.click(screen.getByText('more'));
      await waitFor(() => expect(calls.effective).toHaveLength(1));
      await shows('later', 'true|unknown');
      expect(screen.getByTestId('first')).toHaveTextContent('true|known');
      await values.release();
      await shows('first', 'false|known');
      await shows('later', 'false|known');
      expect(drawn).toEqual(['true|unknown', 'true|known', 'false|known']);
    });

    it('does not show the defaults as known when the contract changes after a failure', async () => {
      const queryClient = newQueryClient();
      serveSettings(server, { capabilities: 'fail' });
      const drawn = mountReaders(queryClient);
      await shows('first', 'true|known');
      serveSettings(server, { manifestRevision: 20, values: { 'ui.title_art': false } });
      await act(() => queryClient.invalidateQueries());
      await shows('first', 'false|known');
      const values = heldBack();
      const calls = serveSettings(server, {
        values: { 'ui.title_art': false },
        effectiveGate: values.gate,
      });
      act(() => void queryClient.invalidateQueries({ queryKey: ['settings', 'capabilities'] }));
      await waitFor(() => expect(calls.effective).toHaveLength(1));
      await shows('first', 'true|unknown');
      await values.release();
      await shows('first', 'false|known');
      expect(drawn.slice(3)).toEqual(['true|unknown', 'false|known']);
    });
  });

  it('shares one capability read and one value read between consumers', async () => {
    const calls = serveSettings(server);
    renderWithSilo(
      <>
        <Consumer name="a" />
        <Consumer name="b" />
        <AllValues />
      </>,
      { session: sessionOf() },
    );
    await shows('a', 'true|known');
    await shows('b', 'true|known');
    await shows('all', 'ui.title_art');
    expect(calls.capabilities).toHaveLength(1);
    expect(calls.effective).toHaveLength(1);
  });

  it('does not send a key the manifest revision does not cover', async () => {
    const calls = serveSettings(server, { manifestRevision: 16 });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await shows('all', 'ui.title_art');
    const asked = new URL(calls.effective[0]!.url).searchParams.getAll('keys');
    expect(asked).toEqual(keysKnownAt(16));
    expect(asked).toContain('ui.title_art');
    expect(asked).not.toContain('catalog.hide_unwatched_episode_images');
    expect(asked).toContain('playback.intro_skip_mode');
  });

  it('on a server older than revision 7 asks for the legacy intro key and derives the mode', async () => {
    const calls = serveSettings(server, {
      manifestRevision: 6,
      values: { 'playback.auto_skip_intro': true },
    });
    function Mode() {
      const { value, known } = useProfileSetting('playback.intro_skip_mode');
      return <div data-testid="mode">{known ? value : 'unknown'}</div>;
    }
    renderWithSilo(<Mode />, { session: sessionOf() });
    await shows('mode', 'always');
    const asked = new URL(calls.effective[0]!.url).searchParams.getAll('keys');
    expect(asked).toContain('playback.auto_skip_intro');
    expect(asked).not.toContain('playback.intro_skip_mode');
  });

  it('returns typed values: numbers, enums and objects, not only booleans', async () => {
    serveSettings(server, {
      values: {
        'playback.next_up_prompt_seconds': 60,
        'playback.intro_skip_mode': 'never',
        'playback.subtitle_appearance': { position: 'top' },
        'playback.auto_play_next': false,
      },
    });
    function Typed() {
      const seconds = useProfileSetting('playback.next_up_prompt_seconds').value;
      const mode = useProfileSetting('playback.intro_skip_mode').value;
      const look = useProfileSetting('playback.subtitle_appearance').value;
      const next = useProfileSetting('playback.auto_play_next').value;
      // Compile-time proof of the inference: a number, a literal union, an object, a boolean.
      const sum: number = seconds + 1;
      return (
        <div data-testid="typed">
          {sum}|{mode}|{look.position}|{look.fontSize}|{String(next)}
        </div>
      );
    }
    renderWithSilo(<Typed />, { session: sessionOf() });
    await shows('typed', '61|never|top|large|false');
  });

  it('keeps a bad server value out of the screens', async () => {
    serveSettings(server, {
      values: { 'playback.next_up_prompt_seconds': 999, 'ui.title_art': 'maybe' },
    });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await shows('all', '"playback.next_up_prompt_seconds":30');
    expect(screen.getByTestId('all')).toHaveTextContent('"ui.title_art":true');
  });

  it('on a server older than every key asks only for the legacy intro key', async () => {
    const calls = serveSettings(server, { manifestRevision: 0 });
    renderWithSilo(<Consumer />, { session: sessionOf() });
    await shows('consumer', 'true|known');
    expect(new URL(calls.effective[0]!.url).searchParams.getAll('keys')).toEqual([
      'playback.auto_skip_intro',
    ]);
  });

  it.each([
    ['not_configured', { state: 'not_configured' as const }],
    ['unsupported', { state: 'unsupported' as const }],
    ['not allowed', { allowed: false }],
  ])(
    'uses the defaults and reads no values when the capability is %s',
    async (_name, capabilities) => {
      const calls = serveSettings(server, { capabilities, values: { 'ui.title_art': false } });
      renderWithSilo(<Consumer />, { session: sessionOf() });
      await shows('consumer', 'true|known');
      expect(calls.effective).toHaveLength(0);
    },
  );

  it('uses the defaults when the capability read fails', async () => {
    const calls = serveSettings(server, { capabilities: 'fail' });
    renderWithSilo(<Consumer />, { session: sessionOf() });
    await shows('consumer', 'true|known');
    expect(calls.effective).toHaveLength(0);
  });

  it('uses the defaults when the value read fails', async () => {
    serveSettings(server, { effective: 'fail', values: { 'ui.title_art': false } });
    renderWithSilo(<Consumer />, { session: sessionOf() });
    await shows('consumer', 'true|known');
  });

  it('uses the defaults when the server refuses a key (422)', async () => {
    // The manifest claims revision 40 but does not know title art: the whole read is refused.
    serveSettings(server, {
      introducedIn: { 'ui.title_art': 99 },
      values: { 'ui.title_art': false },
    });
    renderWithSilo(<AllValues />, { session: sessionOf() });
    await shows('all', '"ui.title_art":true');
  });

  it('is known with the defaults, and asks nothing, while no profile is open', async () => {
    const calls = serveSettings(server);
    renderWithSilo(<Consumer />, { session: sessionOf(null) });
    await shows('consumer', 'true|known');
    expect(calls.capabilities).toHaveLength(0);
    expect(calls.effective).toHaveLength(0);
  });

  it('reads again for another profile', async () => {
    const calls = serveSettings(server);
    const session = sessionOf('p1');
    // The consumer sits under the component that re-renders, as a screen does after a switch.
    function SwitchProfile() {
      const [, render] = useState(0);
      return (
        <>
          <button
            onClick={() => {
              session.update({ profileId: 'p2' });
              render((n) => n + 1);
            }}
          >
            switch
          </button>
          <Consumer />
        </>
      );
    }
    renderWithSilo(<SwitchProfile />, { session });
    await shows('consumer', 'true|known');
    fireEvent.click(screen.getByText('switch'));
    await waitFor(() => expect(calls.effective).toHaveLength(2));
    expect(calls.effective[1]!.headers.get('X-Profile-Id')).toBe('p2');
    expect(calls.capabilities[1]!.headers.get('X-Profile-Id')).toBe('p2');
  });
});

describe('ProfileSettingsSync', () => {
  it('reads the values again when the page becomes visible', async () => {
    const calls = serveSettings(server);
    renderWithSilo(
      <>
        <ProfileSettingsSync />
        <Consumer />
      </>,
      { session: sessionOf() },
    );
    await shows('consumer', 'true|known');
    expect(calls.effective).toHaveLength(1);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(calls.effective).toHaveLength(2));
    // Hidden is not "back in the foreground".
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(calls.effective).toHaveLength(2);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('reads the values again when the app is launched again', async () => {
    let relaunch: () => void = () => {};
    setPlatformForTests({
      ...getPlatform(),
      onRelaunch: (handler) => {
        relaunch = () => handler({});
        return () => {};
      },
    });
    const calls = serveSettings(server);
    renderWithSilo(
      <>
        <ProfileSettingsSync />
        <Consumer />
      </>,
      { session: sessionOf() },
    );
    await shows('consumer', 'true|known');
    act(() => relaunch());
    await waitFor(() => expect(calls.effective).toHaveLength(2));
  });
});

describe('useSetProfileSettingAt at the profile_device scope', () => {
  interface Put {
    key: string;
    scope: string | null;
    profile: string | null;
    body: unknown;
  }

  function serveWrite(puts: Put[], answer?: (value: unknown) => unknown) {
    server.use(
      http.put(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request, params }) => {
        const body = (await request.json()) as { value: unknown };
        puts.push({
          key: String(params.key),
          scope: new URL(request.url).searchParams.get('scope'),
          profile: request.headers.get('X-Profile-Id'),
          body,
        });
        return HttpResponse.json({
          key: params.key,
          scope: 'profile_device',
          value: answer ? answer(body.value) : body.value,
          revision: 1,
        });
      }),
    );
  }

  function Toggle() {
    const { value } = useProfileSetting('playback.auto_play_next');
    const set = useSetProfileSettingAt('profile_device');
    return (
      <div>
        <div data-testid="next">{String(value)}</div>
        <button onClick={() => void set('playback.auto_play_next', !value)}>toggle</button>
      </div>
    );
  }

  it('writes one key at the profile_device scope and updates the shared values', async () => {
    serveSettings(server);
    const puts: Put[] = [];
    serveWrite(puts);
    renderWithSilo(
      <>
        <Toggle />
        <Consumer />
      </>,
      { session: sessionOf() },
    );
    await shows('next', 'true');
    await shows('consumer', 'true|known');
    fireEvent.click(screen.getByText('toggle'));
    await shows('next', 'false');
    expect(puts).toEqual([
      {
        key: 'playback.auto_play_next',
        scope: 'profile_device',
        profile: 'p1',
        body: { value: false },
      },
    ]);
  });

  it('follows the value the server stored, not the one that was sent', async () => {
    serveSettings(server);
    // The server answers true although the toggle sent false.
    serveWrite([], () => true);
    renderWithSilo(<Toggle />, { session: sessionOf() });
    await shows('next', 'true');
    fireEvent.click(screen.getByText('toggle'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByTestId('next')).toHaveTextContent('true');
  });

  it('rejects and leaves the cache alone when the write fails', async () => {
    serveSettings(server);
    server.use(
      http.put(
        `${BASE_URL}/api/v2/settings/values/:key`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    let failure: unknown = null;
    function Failing() {
      const { value } = useProfileSetting('playback.auto_play_next');
      const set = useSetProfileSettingAt('profile_device');
      return (
        <div>
          <div data-testid="next">{String(value)}</div>
          <button onClick={() => set('playback.auto_play_next', false).catch((e) => (failure = e))}>
            go
          </button>
        </div>
      );
    }
    renderWithSilo(<Failing />, { session: sessionOf() });
    await shows('next', 'true');
    fireEvent.click(screen.getByText('go'));
    await waitFor(() => expect(failure).not.toBeNull());
    // Let a (wrong) cache update render before looking.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByTestId('next')).toHaveTextContent('true');
  });

  /** `onWrite` hands the write's promise to a test that expects it to reject. */
  function Seconds({ onWrite }: { onWrite?: (write: Promise<void>) => void }) {
    const { value } = useProfileSetting('playback.next_up_prompt_seconds');
    const set = useSetProfileSettingAt('profile_device');
    return (
      <div>
        <div data-testid="seconds">{value}</div>
        <button
          onClick={() => {
            const write = set('playback.next_up_prompt_seconds', 45);
            if (onWrite) onWrite(write);
            else void write;
          }}
        >
          set
        </button>
      </div>
    );
  }

  it('keeps a seeded non-default value in the cache when the write fails', async () => {
    serveSettings(server, { values: { 'playback.next_up_prompt_seconds': 60 } });
    server.use(
      http.put(
        `${BASE_URL}/api/v2/settings/values/:key`,
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    let write: Promise<void> | undefined;
    renderWithSilo(<Seconds onWrite={(p) => (write = p)} />, { session: sessionOf() });
    await shows('seconds', '60');
    fireEvent.click(screen.getByText('set'));
    await expect(write).rejects.toThrow(/500/);
    // Let a (wrong) cache update render before looking.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(screen.getByTestId('seconds')).toHaveTextContent('60');
  });

  it('stores the value the server answered, not the one sent', async () => {
    serveSettings(server, { values: { 'playback.next_up_prompt_seconds': 60 } });
    serveWrite([], () => 30);
    renderWithSilo(<Seconds />, { session: sessionOf() });
    await shows('seconds', '60');
    fireEvent.click(screen.getByText('set'));
    await shows('seconds', '30');
  });

  it('keeps the sent value when the answered one is of the wrong type', async () => {
    serveSettings(server, { values: { 'playback.next_up_prompt_seconds': 60 } });
    serveWrite([], () => 'soon');
    renderWithSilo(<Seconds />, { session: sessionOf() });
    await shows('seconds', '60');
    fireEvent.click(screen.getByText('set'));
    await shows('seconds', '45');
  });
});

describe('useServerKnowsSetting', () => {
  function Knows({ name }: { name: 'playback.subtitle_appearance' | 'ui.title_art' }) {
    return <div data-testid="knows">{String(useServerKnowsSetting(name))}</div>;
  }

  it('is true once the manifest revision covers the key, and false below it', async () => {
    serveSettings(server, { manifestRevision: 1 });
    renderWithSilo(<Knows name="playback.subtitle_appearance" />, { session: sessionOf() });
    await shows('knows', 'true');
    cleanup();
    renderWithSilo(<Knows name="ui.title_art" />, { session: sessionOf() });
    // ui.title_art came with revision 16.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByTestId('knows')).toHaveTextContent('false');
  });

  it('is false while unanswered, without a contract, and without a profile', async () => {
    serveSettings(server, { capabilities: { state: 'unsupported' } });
    renderWithSilo(<Knows name="playback.subtitle_appearance" />, { session: sessionOf() });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByTestId('knows')).toHaveTextContent('false');
    cleanup();
    renderWithSilo(<Knows name="playback.subtitle_appearance" />, { session: sessionOf(null) });
    expect(screen.getByTestId('knows')).toHaveTextContent('false');
  });
});

describe('useResetProfileDeviceSetting', () => {
  interface Delete {
    key: string;
    scope: string | null;
    profile: string | null;
  }

  function Reset({ onDone }: { onDone?: (error: unknown) => void }) {
    const { value } = useProfileSetting('playback.next_up_prompt_seconds');
    const reset = useResetProfileDeviceSetting();
    return (
      <div>
        <div data-testid="seconds">{value}</div>
        <button
          onClick={() =>
            reset('playback.next_up_prompt_seconds').then(
              () => onDone?.(null),
              (error) => onDone?.(error),
            )
          }
        >
          reset
        </button>
      </div>
    );
  }

  it('deletes the profile_device value and reads the effective values again', async () => {
    const values: Record<string, unknown> = { 'playback.next_up_prompt_seconds': 60 };
    const calls = serveSettings(server, { values });
    const deletes: Delete[] = [];
    server.use(
      http.delete(`${BASE_URL}/api/v2/settings/values/:key`, ({ request, params }) => {
        deletes.push({
          key: String(params.key),
          scope: new URL(request.url).searchParams.get('scope'),
          profile: request.headers.get('X-Profile-Id'),
        });
        delete values[String(params.key)];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithSilo(<Reset />, { session: sessionOf() });
    await shows('seconds', '60');
    fireEvent.click(screen.getByText('reset'));
    // The default (30) is back once the answer of the second read is in.
    await shows('seconds', '30');
    expect(deletes).toEqual([
      { key: 'playback.next_up_prompt_seconds', scope: 'profile_device', profile: 'p1' },
    ]);
    expect(calls.effective).toHaveLength(2);
  });

  it('has the effective value in the cache when the reset resolves, even if the read is slow', async () => {
    const values: Record<string, unknown> = { 'playback.next_up_prompt_seconds': 60 };
    serveSettings(server, { values });
    server.use(
      http.delete(`${BASE_URL}/api/v2/settings/values/:key`, ({ params }) => {
        delete values[String(params.key)];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const seen: unknown[] = [];
    const client = newQueryClient();
    const onDone = () => {
      const [entry] = client.getQueriesData<Record<string, unknown>>({
        queryKey: ['settings', 'effective'],
      });
      seen.push(entry?.[1]?.['playback.next_up_prompt_seconds']);
    };
    renderWithSilo(<Reset onDone={onDone} />, { session: sessionOf(), queryClient: client });
    await shows('seconds', '60');
    // From now on the effective read takes a while.
    server.use(
      http.get(`${BASE_URL}/api/v2/settings/values/effective`, async ({ request }) => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        const keys = new URL(request.url).searchParams.getAll('keys');
        return HttpResponse.json({
          items: keys.map((key) => ({
            key,
            value: key === 'playback.next_up_prompt_seconds' ? 30 : undefined,
            source: 'default',
            definition_revision: 1,
          })),
          revision: 40,
        });
      }),
    );
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toBe(30);
  });

  it('rejects without a request when no profile is open', async () => {
    serveSettings(server);
    const sent: string[] = [];
    server.use(
      http.delete(`${BASE_URL}/api/v2/settings/values/:key`, ({ params }) => {
        sent.push(String(params.key));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const results: unknown[] = [];
    renderWithSilo(<Reset onDone={(error) => results.push(error)} />, {
      session: sessionOf(null),
    });
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]).toBeInstanceOf(Error);
    expect((results[0] as Error).message).toBe('No profile is open');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(sent).toEqual([]);
  });

  it('counts a 404 as done and rejects on any other failure', async () => {
    serveSettings(server);
    let status = 404;
    server.use(
      http.delete(
        `${BASE_URL}/api/v2/settings/values/:key`,
        () => new HttpResponse(null, { status }),
      ),
    );
    const results: unknown[] = [];
    renderWithSilo(<Reset onDone={(error) => results.push(error)} />, { session: sessionOf() });
    await shows('seconds', '30');
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(results).toEqual([null]));
    status = 500;
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(results).toHaveLength(2));
    expect(results[1]).toBeInstanceOf(Error);
  });
});

describe('suggested values', () => {
  function Suggestions() {
    const { suggestions } = useProfileSettings();
    return <div data-testid="suggestions">{JSON.stringify(suggestions)}</div>;
  }

  it('keeps what the server suggests per key from the effective read', async () => {
    serveSettings(server, {
      suggested: { 'catalog.metadata_language': ['en', 'ja'], 'ui.title_art': [] },
    });
    renderWithSilo(<Suggestions />, { session: sessionOf() });
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('suggestions').textContent!)).toEqual({
        'catalog.metadata_language': ['en', 'ja'],
        'ui.title_art': [],
      }),
    );
  });

  it('has none for a key the answer gives no suggestions for', async () => {
    serveSettings(server);
    renderWithSilo(
      <>
        <Suggestions />
        <Consumer />
      </>,
      { session: sessionOf() },
    );
    await shows('consumer', 'true|known');
    expect(screen.getByTestId('suggestions')).toHaveTextContent('{}');
  });
});

describe('the Home and library settings', () => {
  it('have the revisions and defaults of the contract', () => {
    expect(PROFILE_SETTINGS['ui.next_up_mode'].introducedIn).toBe(1);
    expect(PROFILE_SETTINGS['ui.next_up_mode'].default).toBe('combined');
    expect(PROFILE_SETTINGS['ui.next_up_new_releases_first'].introducedIn).toBe(18);
    expect(PROFILE_SETTINGS['ui.next_up_new_releases_first'].default).toBe(false);
    expect(PROFILE_SETTINGS['home.hide_watched_items'].introducedIn).toBe(12);
    expect(PROFILE_SETTINGS['home.hide_watched_items'].default).toBe(false);
    for (const key of ['ui.disabled_library_ids', 'ui.library_order'] as const) {
      expect(PROFILE_SETTINGS[key].introducedIn).toBe(1);
      expect(PROFILE_SETTINGS[key].default).toBeNull();
    }
  });

  it('read the Next Up mode as one of its two values, and nothing else', () => {
    const def = PROFILE_SETTINGS['ui.next_up_mode'];
    expect(def.parse('combined')).toBe('combined');
    expect(def.parse('separate')).toBe('separate');
    expect(def.parse('split')).toBeUndefined();
    expect(def.parse(true)).toBeUndefined();
  });

  it.each(['ui.next_up_new_releases_first', 'home.hide_watched_items'] as const)(
    'read %s as a boolean, and nothing else',
    (key) => {
      expect(PROFILE_SETTINGS[key].parse(true)).toBe(true);
      expect(PROFILE_SETTINGS[key].parse(false)).toBe(false);
      expect(PROFILE_SETTINGS[key].parse('true')).toBeUndefined();
      expect(PROFILE_SETTINGS[key].parse(null)).toBeUndefined();
    },
  );

  it.each(['ui.disabled_library_ids', 'ui.library_order'] as const)(
    'read %s as a list of positive integers',
    (key) => {
      const def = PROFILE_SETTINGS[key];
      expect(def.parse([3, 1])).toEqual([3, 1]);
      expect(def.parse('[2,4]')).toEqual([2, 4]);
      expect(def.parse(null)).toBeNull();
      expect(def.parse('garbage')).toBeNull();
      expect(def.parse(7)).toBeNull();
      expect(def.parse([1, 1.5, 0, -2, 'x', 1, 5])).toEqual([1, 5]);
    },
  );

  it('are profile settings only: this TV cannot hold a value of its own', () => {
    for (const key of [
      'ui.next_up_mode',
      'ui.next_up_new_releases_first',
      'home.hide_watched_items',
      'ui.disabled_library_ids',
      'ui.library_order',
    ] as const) {
      expect(hasDeviceScope(key)).toBe(false);
    }
  });

  it('take the stored value from the effective answer', () => {
    const values = settingValuesFrom([
      { key: 'ui.next_up_mode', value: 'separate' },
      { key: 'ui.next_up_new_releases_first', value: true },
      { key: 'home.hide_watched_items', value: true },
      { key: 'ui.disabled_library_ids', value: [2] },
      { key: 'ui.library_order', value: '[3,2,1]' },
    ]);
    expect(values['ui.next_up_mode']).toBe('separate');
    expect(values['ui.next_up_new_releases_first']).toBe(true);
    expect(values['home.hide_watched_items']).toBe(true);
    expect(values['ui.disabled_library_ids']).toEqual([2]);
    expect(values['ui.library_order']).toEqual([3, 2, 1]);
  });
});

describe('a write that changes what cached reads hold', () => {
  it('lists exactly the keys that change what cached reads hold', () => {
    expect([...SHAPES_CACHED_READS].sort()).toEqual([
      'catalog.metadata_language',
      'catalog.metadata_language_overrides',
      'home.hide_watched_items',
      'playback.audio_language',
      'playback.show_forced_subtitles',
      'playback.subtitle_language',
      'playback.subtitle_mode',
      'ui.disabled_library_ids',
      'ui.next_up_mode',
      'ui.next_up_new_releases_first',
    ]);
  });

  const SHAPING = [
    ['playback.audio_language', 'de'],
    ['catalog.metadata_language', 'de'],
    ['catalog.metadata_language_overrides', { ja: 'en' }],
    ['playback.subtitle_language', 'de'],
    ['playback.subtitle_mode', 'always'],
    ['playback.show_forced_subtitles', false],
    ['ui.next_up_mode', 'separate'],
    ['ui.next_up_new_releases_first', true],
    ['home.hide_watched_items', true],
    ['ui.disabled_library_ids', [2]],
  ] as const;

  function Write({ settingKey, value }: { settingKey: string; value: unknown }) {
    const set = useSetProfileSettingAt('profile');
    const [done, setDone] = useState(false);
    return (
      <>
        <button
          onClick={() =>
            void (set as (key: string, value: unknown) => Promise<void>)(settingKey, value)
              .catch(() => undefined)
              .then(() => setDone(true))
          }
        >
          write
        </button>
        {done ? <p>done</p> : null}
      </>
    );
  }

  /** Reads `key` through the cache the way a page does: it fetches only when the entry is stale. */
  async function visit(queryClient: ReturnType<typeof newQueryClient>, key: string[]) {
    let fetched = 0;
    await queryClient.fetchQuery({
      queryKey: key,
      staleTime: Infinity,
      queryFn: () => ++fetched,
    });
    return fetched;
  }

  async function writeAndCount(settingKey: string, value: unknown, status = 200) {
    serveSettings(server);
    server.use(
      http.put(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request, params }) =>
        status === 200
          ? HttpResponse.json({
              key: params.key,
              scope: 'profile',
              value: ((await request.json()) as { value: unknown }).value,
              revision: 1,
            })
          : new HttpResponse(null, { status }),
      ),
    );
    const queryClient = newQueryClient();
    // `gcTime: 0` would drop an entry nobody observes: hold these like a mounted page does.
    queryClient.setDefaultOptions({ queries: { gcTime: Infinity } });
    renderWithSilo(<Write settingKey={settingKey} value={value} />, {
      session: sessionOf(),
      queryClient,
    });
    expect(await visit(queryClient, ['detail', '1'])).toBe(1);
    expect(await visit(queryClient, ['settings', 'other'])).toBe(1);
    fireEvent.click(screen.getByText('write'));
    await screen.findByText('done');
    return {
      page: await visit(queryClient, ['detail', '1']),
      settings: await visit(queryClient, ['settings', 'other']),
    };
  }

  it.each(SHAPING)(
    'after %s is written, a cached page is read again and a settings read is not',
    async (key, value) => {
      const { page, settings } = await writeAndCount(key, value);
      expect(page).toBe(1);
      expect(settings).toBe(0);
    },
  );

  /** Renders one read of each kind in use, and a button that writes `settingKey`. */
  async function writeWithReadsInUse(status: number) {
    const fetched = { page: 0, settings: 0 };
    function Reads() {
      useQuery({ queryKey: ['detail', '2'], queryFn: () => ++fetched.page, staleTime: Infinity });
      useQuery({
        queryKey: ['settings', 'other'],
        queryFn: () => ++fetched.settings,
        staleTime: Infinity,
      });
      return null;
    }
    serveSettings(server);
    server.use(
      http.put(`${BASE_URL}/api/v2/settings/values/:key`, () =>
        status === 200
          ? HttpResponse.json({
              key: 'playback.subtitle_mode',
              scope: 'profile',
              value: 'off',
              revision: 1,
            })
          : new HttpResponse(null, { status }),
      ),
    );
    renderWithSilo(
      <>
        <Reads />
        <Write settingKey="playback.subtitle_mode" value="off" />
      </>,
      { session: sessionOf() },
    );
    await waitFor(() => expect(fetched).toEqual({ page: 1, settings: 1 }));
    fireEvent.click(screen.getByText('write'));
    await screen.findByText('done');
    return fetched;
  }

  it('reads a page that is in use again at once, and leaves a settings read in use alone', async () => {
    const fetched = await writeWithReadsInUse(200);
    await waitFor(() => expect(fetched.page).toBe(2));
    expect(fetched.settings).toBe(1);
  });

  it('fetches nothing for a read in use when the write fails', async () => {
    const fetched = await writeWithReadsInUse(500);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(fetched).toEqual({ page: 1, settings: 1 });
  });

  it('marks nothing when the write fails', async () => {
    const { page } = await writeAndCount('playback.subtitle_language', 'de', 500);
    expect(page).toBe(0);
  });

  it('marks nothing for a setting that changes no cached read', async () => {
    const { page } = await writeAndCount('playback.auto_play_next', false);
    expect(page).toBe(0);
  });

  it('marks nothing for the order of the libraries, which the app applies itself', async () => {
    const { page } = await writeAndCount('ui.library_order', [2, 1]);
    expect(page).toBe(0);
  });

  function Reset({ settingKey }: { settingKey: string }) {
    const reset = useResetProfileSettingAt('profile');
    const [done, setDone] = useState(false);
    return (
      <>
        <button
          onClick={() =>
            void (reset as (key: string) => Promise<void>)(settingKey)
              .catch(() => undefined)
              .then(() => setDone(true))
          }
        >
          reset
        </button>
        {done ? <p>done</p> : null}
      </>
    );
  }

  async function resetAndCount(settingKey: string, status = 204) {
    serveSettings(server);
    server.use(
      http.delete(
        `${BASE_URL}/api/v2/settings/values/:key`,
        () => new HttpResponse(null, { status }),
      ),
    );
    const queryClient = newQueryClient();
    queryClient.setDefaultOptions({ queries: { gcTime: Infinity } });
    renderWithSilo(<Reset settingKey={settingKey} />, {
      session: sessionOf(),
      queryClient,
      cardPrefs: false,
    });
    expect(await visit(queryClient, ['detail', '1'])).toBe(1);
    expect(await visit(queryClient, ['settings', 'other'])).toBe(1);
    fireEvent.click(screen.getByText('reset'));
    await screen.findByText('done');
    return {
      page: await visit(queryClient, ['detail', '1']),
      settings: await visit(queryClient, ['settings', 'other']),
    };
  }

  it.each(SHAPING.map(([key]) => key))(
    'after %s is reset, a cached page is read again and a settings read is not',
    async (key) => {
      const { page, settings } = await resetAndCount(key);
      expect(page).toBe(1);
      expect(settings).toBe(0);
    },
  );

  it('counts a reset that found nothing (404) as done and reads the pages again', async () => {
    expect((await resetAndCount('ui.next_up_mode', 404)).page).toBe(1);
  });

  it('marks nothing when the reset fails', async () => {
    expect((await resetAndCount('ui.next_up_mode', 500)).page).toBe(0);
  });

  it('marks nothing when a setting that changes no cached read is reset', async () => {
    expect((await resetAndCount('playback.auto_play_next')).page).toBe(0);
  });
});

describe('useRereadEffectiveSettings', () => {
  it('resolves only once the effective values have been read again', async () => {
    const hold: { gate?: Promise<void> } = {};
    let release!: () => void;
    const calls = serveSettings(server, { effectiveGate: () => hold.gate });
    const outcome = { resolved: false };
    function Probe() {
      useProfileSettings();
      const reread = useRereadEffectiveSettings();
      return (
        <button
          onClick={() =>
            void reread().then(() => {
              outcome.resolved = true;
            })
          }
        >
          reread
        </button>
      );
    }
    renderWithSilo(<Probe />, { session: sessionOf() });
    await waitFor(() => expect(calls.effective).toHaveLength(1));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    hold.gate = new Promise<void>((resolve) => (release = resolve));
    fireEvent.click(screen.getByText('reread'));
    await waitFor(() => expect(calls.effective).toHaveLength(2));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(outcome.resolved).toBe(false);
    await act(async () => release());
    await waitFor(() => expect(outcome.resolved).toBe(true));
  });
});
