import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { catalogItem } from '../../test/flowFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import {
  serveLayeredSettings,
  serveSettings,
  type SettingsServe,
} from '../../test/settingsFixtures';
import { BASE_URL } from '../../test/apiFixtures';
import { Hero } from '../home/Hero';
import { PROFILE_SETTINGS } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';
import { TitleArtAllDevicesRow, TitleArtRow } from './TitleArtRows';
import { useTitleArtSetting } from './titleArt';
import { launchProps } from '../../test/launchFixtures';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  window.localStorage.clear();
});

const SAVE_FAILED = 'This setting could not be saved. Try again.';
const PROFILE_SCOPE = 'Applies to this profile on all devices';

const signedIn = () => {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return session;
};

interface Open {
  profile?: Record<string, unknown>;
  device?: Record<string, unknown>;
  serve?: SettingsServe;
  lang?: 'de' | 'en';
  /** Resolves once the section list is there, without waiting for the section's first row. */
  manifestRevision?: number;
}

/** Opens the screen on the Appearance section against a server with a profile and a device layer. */
async function openSection(options: Open = {}) {
  const fake = serveLayeredSettings(server, {
    profile: options.profile,
    device: options.device,
    serve: { manifestRevision: options.manifestRevision, ...options.serve },
  });
  const view = renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
    lang: options.lang,
    session: signedIn(),
  });
  const nav = await screen.findByRole('button', {
    name: options.lang === 'de' ? 'Darstellung' : 'Appearance',
  });
  await selectSection(nav);
  return { ...fake, nav, ...view };
}

const row = (id: string) => screen.getByTestId(id);
const rowBox = (id: string) => row(id).closest('.settings-row')!;
const radio = (id: string, name: string) => within(row(id)).getByRole('radio', { name });
const marked = (id: string) =>
  within(row(id))
    .getAllByRole('radio')
    .filter((pill) => pill.getAttribute('aria-checked') === 'true')
    .map((pill) => pill.textContent);
const labels = (id: string) =>
  within(row(id))
    .getAllByRole('radio')
    .map((pill) => pill.textContent);
const click = (id: string, name: string) => fireEvent.click(radio(id, name));
const note = () => screen.getByTestId('settings-title-art-note').textContent;
const resetButton = () => screen.queryByTestId('settings-title-art-reset');
const failureLines = () => screen.queryAllByText(SAVE_FAILED);

/** Runs `body` with the manifest revision that introduced `key` set to `revision`. */
async function introducedAt(
  key: keyof typeof PROFILE_SETTINGS,
  revision: number,
  body: () => Promise<void>,
) {
  const def = PROFILE_SETTINGS[key] as { introducedIn: number };
  const before = def.introducedIn;
  def.introducedIn = revision;
  try {
    await body();
  } finally {
    def.introducedIn = before;
  }
}

describe('the Appearance section', () => {
  const sections = () =>
    within(screen.getByRole('navigation'))
      .getAllByRole('button')
      .map((button) => button.textContent);
  const headings = () =>
    Array.from(document.querySelectorAll('.settings-pane .settings-group')).map(
      (heading) => heading.textContent,
    );

  it('sits between Language & Subtitles and This TV, titled Appearance', async () => {
    await openSection();
    expect(sections()).toEqual([
      'Playback',
      'Language & Subtitles',
      'Appearance',
      'Home & Libraries',
      'This TV',
      'About Chute',
    ]);
    expect(screen.getByRole('heading', { level: 2, name: 'Appearance' })).toBeInTheDocument();
    expect(screen.getByTestId('settings-pane-appearance')).toBeInTheDocument();
  });

  it('is called Darstellung in German', async () => {
    await openSection({ lang: 'de' });
    expect(sections()).toEqual([
      'Wiedergabe',
      'Sprache & Untertitel',
      'Darstellung',
      'Start & Mediatheken',
      'Dieser TV',
      'Über Chute',
    ]);
  });

  it('has the groups Title pages, Spoilers, Posters, Date & time and Text & contrast, in that order', async () => {
    await openSection();
    await screen.findByTestId('settings-time-format');
    expect(headings()).toEqual([
      'Title pages',
      'Spoilers',
      'Posters',
      'Date & time',
      'Text & contrast',
    ]);
  });

  it('has the groups in German', async () => {
    await openSection({ lang: 'de' });
    await screen.findByTestId('settings-time-format');
    expect(headings()).toEqual([
      'Titelseiten',
      'Spoiler',
      'Poster',
      'Datum & Uhrzeit',
      'Text & Kontrast',
    ]);
  });

  it('walks down through every row, with the pills and Back on the way', async () => {
    await openSection({ device: { 'ui.title_art': false } });
    await screen.findByTestId('settings-time-format');
    const focusedRow = () =>
      document.activeElement?.closest('[data-testid^="settings-"]')?.getAttribute('data-testid');
    await pressKey(KEY.right);
    await waitFor(() => expect(focusedRow()).toBe('settings-title-art'));
    // The first row is entered on its marked pill (Off), Right has no pill beyond it.
    expect(document.activeElement).toHaveTextContent('Off');
    await pressKey(KEY.right);
    expect(document.activeElement).toHaveTextContent('Off');
    await pressKey(KEY.left);
    expect(document.activeElement).toHaveTextContent('On');
    const walked: (string | null | undefined)[] = [focusedRow()];
    for (let i = 0; i < 13; i += 1) {
      await pressKey(KEY.down);
      walked.push(focusedRow());
    }
    expect(walked).toEqual([
      'settings-title-art',
      'settings-title-art-all',
      'settings-title-art-reset',
      'settings-theme-music',
      'settings-theme-music-loop',
      'settings-spoiler-images',
      'settings-spoiler-overviews',
      'settings-badges',
      'settings-choose-badges',
      'settings-date-format',
      'settings-time-format',
      'settings-text-size',
      'settings-text-weight',
      'settings-contrast',
    ]);
    // The last row stays.
    await pressKey(KEY.down);
    expect(focusedRow()).toBe('settings-contrast');
    // Left past the first pill goes back to the list, and so does Back.
    await pressKey(KEY.left);
    await pressKey(KEY.left);
    await pressKey(KEY.left);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Appearance' })).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(focusedRow()).toBe('settings-contrast'));
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Appearance' })).toHaveFocus());
  });

  it('is gone when the server knows none of its keys', async () => {
    const { calls } = await (async () => {
      const fake = serveLayeredSettings(server, { serve: { manifestRevision: 0 } });
      renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
        lang: undefined,
        session: signedIn(),
      });
      await screen.findByRole('button', { name: 'This TV' });
      return fake;
    })();
    await waitFor(() => expect(calls.capabilities).toHaveLength(1));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(sections()).toEqual(['This TV', 'About Chute']);
  });

  it('shows only the groups whose keys the server knows', async () => {
    // Revision 10 knows the badges (8) and the date and time formats (1), not the rest.
    await openSection({ manifestRevision: 10 });
    await screen.findByTestId('settings-time-format');
    expect(headings()).toEqual(['Posters', 'Date & time', 'Text & contrast']);
    expect(screen.queryByTestId('settings-title-art')).toBeNull();
    expect(screen.queryByTestId('settings-theme-music')).toBeNull();
    expect(screen.queryByTestId('settings-spoiler-images')).toBeNull();
  });

  it.each([11, 15])(
    'at revision %i shows the theme music and none of the title art rows',
    async (revision) => {
      // The device value cannot reach a server that does not know the key.
      await openSection({ manifestRevision: revision, device: { 'ui.title_art': false } });
      await screen.findByTestId('settings-theme-music');
      for (const id of [
        'settings-title-art',
        'settings-title-art-all',
        'settings-title-art-reset',
      ]) {
        expect(screen.queryByTestId(id)).toBeNull();
      }
      expect(headings()).toEqual(['Title pages', 'Posters', 'Date & time', 'Text & contrast']);
    },
  );

  it('shows the title art rows from revision 16 on', async () => {
    await openSection({ manifestRevision: 16 });
    await screen.findByTestId('settings-title-art');
    expect(screen.getByTestId('settings-title-art-all')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-spoiler-images')).toBeNull();
  });
});

interface PillRowCase {
  id: string;
  key: keyof typeof PROFILE_SETTINGS;
  title: string;
  hint: string;
  de: { title: string; hint: string };
  pills: string[];
  values: unknown[];
  fallback: unknown;
  /** This TV may hold its own value of the key, which outranks the profile's. */
  device: boolean;
  /** Which value is marked when nothing is stored, and the pill's text. */
  defaultPill: string;
}

const ON_OFF = ['On', 'Off'];
const PILL_ROWS: PillRowCase[] = [
  {
    id: 'settings-theme-music',
    key: 'ui.theme_music_enabled',
    title: 'Theme music',
    hint: 'Plays a title’s theme while its page is open, when the server has one.',
    de: {
      title: 'Titelmusik',
      hint: 'Spielt die Titelmusik, solange die Seite eines Titels offen ist, wenn der Server eine hat.',
    },
    pills: ON_OFF,
    values: [true, false],
    fallback: false,
    device: true,
    defaultPill: 'Off',
  },
  {
    id: 'settings-theme-music-loop',
    key: 'ui.theme_music_loop',
    title: 'Repeat theme music',
    hint: 'Starts the theme again when it ends, as long as the page stays open.',
    de: {
      title: 'Titelmusik wiederholen',
      hint: 'Startet die Titelmusik neu, wenn sie endet, solange die Seite offen bleibt.',
    },
    pills: ON_OFF,
    values: [true, false],
    fallback: false,
    device: true,
    defaultPill: 'Off',
  },
  {
    id: 'settings-spoiler-images',
    key: 'catalog.hide_unwatched_episode_images',
    title: 'Blur unwatched episode images',
    hint: 'Blurs an episode’s picture until you start watching it.',
    de: {
      title: 'Bilder ungesehener Folgen unscharf zeigen',
      hint: 'Zeigt das Bild einer Folge unscharf, bis du sie anfängst.',
    },
    pills: ON_OFF,
    values: [true, false],
    fallback: false,
    device: false,
    defaultPill: 'Off',
  },
  {
    id: 'settings-spoiler-overviews',
    key: 'catalog.hide_unwatched_episode_overviews',
    title: 'Hide unwatched episode descriptions',
    hint: 'Hides an episode’s description until you start watching it.',
    de: {
      title: 'Beschreibungen ungesehener Folgen verbergen',
      hint: 'Verbirgt die Beschreibung einer Folge, bis du sie anfängst.',
    },
    pills: ON_OFF,
    values: [true, false],
    fallback: false,
    device: false,
    defaultPill: 'Off',
  },
  {
    id: 'settings-date-format',
    key: 'ui.date_format',
    title: 'Date format',
    hint: 'How dates are written in the app.',
    de: { title: 'Datumsformat', hint: 'Wie die App Datumsangaben schreibt.' },
    pills: ['Match device', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'],
    values: ['auto', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'],
    fallback: 'auto',
    device: false,
    defaultPill: 'Match device',
  },
  {
    id: 'settings-time-format',
    key: 'ui.time_format',
    title: 'Time format',
    hint: 'How clock times are written in the app.',
    de: { title: 'Uhrzeitformat', hint: 'Wie die App Uhrzeiten schreibt.' },
    pills: ['Match device', '12-hour', '24-hour'],
    values: ['auto', '12h', '24h'],
    fallback: 'auto',
    device: false,
    defaultPill: 'Match device',
  },
];

describe.each(PILL_ROWS)('the row $title', (c) => {
  // The pills that are not the default, as [pill, written value].
  const picks = () => c.pills.map((pill, index) => [pill, c.values[index]] as const);
  const other = () => picks().find(([pill]) => pill !== c.defaultPill)!;

  it('has its title, hint and profile scope line, and its pills in order', async () => {
    await openSection();
    await screen.findByTestId(c.id);
    const box = rowBox(c.id);
    expect(box).toHaveTextContent(c.title);
    expect(box).toHaveTextContent(c.hint.replace('’', "'"));
    expect(box).toHaveTextContent(PROFILE_SCOPE);
    expect(labels(c.id)).toEqual(c.pills);
  });

  it('has its title and hint in German', async () => {
    await openSection({ lang: 'de' });
    await screen.findByTestId(c.id);
    expect(rowBox(c.id)).toHaveTextContent(c.de.title);
    expect(rowBox(c.id)).toHaveTextContent(c.de.hint);
  });

  it('marks the default while nothing is stored', async () => {
    await openSection();
    await screen.findByTestId(c.id);
    expect(marked(c.id)).toEqual([c.defaultPill]);
  });

  it.each(c.pills.map((pill, index) => [pill, index] as const))(
    'marks %s for the stored value that stands for it',
    async (pill, index) => {
      await openSection({ profile: { [c.key]: c.values[index] } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(marked(c.id)).toEqual([pill]));
    },
  );

  it('writes the picked value at the profile, and marks it once the server answered', async () => {
    const { writes } = await openSection();
    await screen.findByTestId(c.id);
    const [pill, value] = other();
    click(c.id, pill);
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts).toEqual([{ key: c.key, scope: 'profile', value }]);
    expect(writes.deletes).toEqual([]);
    await waitFor(() => expect(marked(c.id)).toEqual([pill]));
  });

  if (c.device) {
    it('drops this TV’s own value after the write when that was the one in effect', async () => {
      const { writes } = await openSection({ device: { [c.key]: true } });
      await screen.findByTestId(c.id);
      await waitFor(() => expect(marked(c.id)).toEqual(['On']));
      click(c.id, 'Off');
      await waitFor(() => expect(writes.deletes).toHaveLength(1));
      expect(writes.order).toEqual(['PUT profile', 'DELETE profile_device']);
      expect(writes.deletes).toEqual([{ key: c.key, scope: 'profile_device' }]);
      await waitFor(() => expect(marked(c.id)).toEqual(['Off']));
    });
  } else {
    it('never touches this TV’s scope', async () => {
      const { writes } = await openSection();
      await screen.findByTestId(c.id);
      click(c.id, other()[0]);
      await waitFor(() => expect(marked(c.id)).toEqual([other()[0]]));
      expect(writes.deletes).toEqual([]);
    });
  }

  it('leaves this TV’s value alone when the profile’s was the one in effect', async () => {
    const { writes } = await openSection({ profile: { [c.key]: c.fallback } });
    await screen.findByTestId(c.id);
    click(c.id, other()[0]);
    await waitFor(() => expect(marked(c.id)).toEqual([other()[0]]));
    expect(writes.deletes).toEqual([]);
  });

  it('keeps the shown value and says so when the write fails', async () => {
    const { writes } = await openSection();
    await screen.findByTestId(c.id);
    writes.putStatus = 500;
    click(c.id, other()[0]);
    const line = await screen.findByText(SAVE_FAILED);
    expect(line.closest('.settings-row')).toBe(rowBox(c.id));
    expect(marked(c.id)).toEqual([c.defaultPill]);
  });

  it('is hidden when the server does not know the key', async () => {
    await introducedAt(c.key, 99, async () => {
      const { calls } = await openSection();
      await waitFor(() => expect(calls.effective).toHaveLength(1));
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByTestId(c.id)).toBeNull();
      // The other rows of the section stay.
      expect(screen.getByTestId('settings-badges')).toBeInTheDocument();
    });
  });
});

describe('the title art rows', () => {
  /** Enters the section's rows and presses `key` after walking to the row. */
  const press = async (...keys: number[]) => {
    for (const key of keys) await pressKey(key);
  };

  describe('the pills and the note, by where the value comes from', () => {
    it('shows the server default, On, with its note, and no reset row', async () => {
      await openSection();
      await screen.findByTestId('settings-title-art');
      expect(marked('settings-title-art')).toEqual(['On']);
      expect(marked('settings-title-art-all')).toEqual(['Off']);
      expect(note()).toBe('Using the server’s default (On).'.replace('’', "'"));
      expect(resetButton()).toBeNull();
    });

    it('names the server default in the note when an administrator turned it off', async () => {
      await openSection({ serve: { defaults: { 'ui.title_art': false } } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art')).toEqual(['Off']));
      expect(marked('settings-title-art-all')).toEqual(['Off']);
      expect(note()).toBe("Using the server's default (Off).");
      expect(resetButton()).toBeNull();
    });

    it('counts a value from any other scope as the server’s default', async () => {
      serveSettings(server, {
        values: { 'ui.title_art': false },
        sources: { 'ui.title_art': 'account' },
      });
      renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
        session: signedIn(),
      });
      await selectSection(await screen.findByRole('button', { name: 'Appearance' }));
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art')).toEqual(['Off']));
      expect(note()).toBe("Using the server's default (Off).");
      expect(resetButton()).toBeNull();
    });

    it('shows this TV’s own value with its note and the reset row', async () => {
      await openSection({ device: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art')).toEqual(['Off']));
      expect(marked('settings-title-art-all')).toEqual(['Off']);
      expect(note()).toBe('Applies only on this TV. Your other devices keep their own choice.');
      expect(resetButton()).toHaveTextContent('Use the server’s default'.replace('’', "'"));
    });

    it('shows the profile’s value, which outranks this TV’s, with its note and the reset row', async () => {
      await openSection({ profile: { 'ui.title_art': true }, device: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      expect(marked('settings-title-art')).toEqual(['On']);
      expect(note()).toBe(
        'Applies on every device of this profile. Changing it here changes it everywhere.',
      );
      expect(resetButton()).toBeInTheDocument();
    });

    it('has the titles, hints and notes in German', async () => {
      await openSection({ lang: 'de', profile: { 'ui.title_art': true } });
      await screen.findByTestId('settings-title-art');
      expect(rowBox('settings-title-art')).toHaveTextContent('Titelgrafik anzeigen');
      expect(rowBox('settings-title-art')).toHaveTextContent(
        'Zeigt das Logo eines Titels als Namen auf seiner Seite und auf Home, wenn es eines gibt. Aus zeigt den Namen immer als Text.',
      );
      expect(rowBox('settings-title-art-all')).toHaveTextContent('Für alle Geräte übernehmen');
      expect(rowBox('settings-title-art-all')).toHaveTextContent(
        'Nutzt diese Wahl auf jedem Gerät, das mit diesem Profil angemeldet ist.',
      );
      await waitFor(() =>
        expect(note()).toBe(
          'Gilt auf jedem Gerät dieses Profils. Eine Änderung hier gilt überall.',
        ),
      );
      expect(resetButton()).toHaveTextContent('Standard des Servers verwenden');
      expect(labels('settings-title-art')).toEqual(['An', 'Aus']);
    });

    it('has the default note in German and the own note', async () => {
      await openSection({ lang: 'de' });
      await screen.findByTestId('settings-title-art');
      expect(note()).toBe('Es gilt der Standard des Servers (An).');
      cleanup();
      await openSection({ lang: 'de', device: { 'ui.title_art': true } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() =>
        expect(note()).toBe(
          'Gilt nur auf diesem TV. Deine anderen Geräte behalten ihre eigene Wahl.',
        ),
      );
    });

    it('has the titles and hints in English, without a scope line', async () => {
      await openSection();
      await screen.findByTestId('settings-title-art');
      expect(rowBox('settings-title-art')).toHaveTextContent('Show title art');
      expect(rowBox('settings-title-art')).toHaveTextContent(
        "Shows a title's logo as its name on its page and on Home when it has one. Off always shows the name as text.",
      );
      expect(rowBox('settings-title-art')).not.toHaveTextContent(PROFILE_SCOPE);
      expect(rowBox('settings-title-art-all')).toHaveTextContent('Apply to all devices');
      expect(rowBox('settings-title-art-all')).toHaveTextContent(
        'Uses this choice on every device signed in to this profile.',
      );
      expect(rowBox('settings-title-art-all')).not.toHaveTextContent(PROFILE_SCOPE);
      expect(labels('settings-title-art')).toEqual(['On', 'Off']);
      expect(labels('settings-title-art-all')).toEqual(['On', 'Off']);
    });
  });

  describe('the main switch', () => {
    it('writes this TV’s own value while the profile’s does not stand, and then reads again', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-title-art');
      click('settings-title-art', 'Off');
      await waitFor(() => expect(marked('settings-title-art')).toEqual(['Off']));
      expect(writes.puts).toEqual([{ key: 'ui.title_art', scope: 'profile_device', value: false }]);
      expect(writes.deletes).toEqual([]);
      // The read after the write brought the new source: the note and the reset row follow.
      expect(note()).toBe('Applies only on this TV. Your other devices keep their own choice.');
      expect(resetButton()).toBeInTheDocument();
    });

    it('writes the profile’s value while it stands, and changes no device value', async () => {
      const { writes, layers } = await openSection({
        profile: { 'ui.title_art': true },
        device: { 'ui.title_art': true },
      });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      click('settings-title-art', 'Off');
      await waitFor(() => expect(marked('settings-title-art')).toEqual(['Off']));
      expect(writes.puts).toEqual([{ key: 'ui.title_art', scope: 'profile', value: false }]);
      expect(writes.deletes).toEqual([]);
      expect(layers.device['ui.title_art']).toBe(true);
      expect(marked('settings-title-art-all')).toEqual(['On']);
    });

    it('writes the value already in effect while it is the server’s default, which makes it this TV’s own', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-title-art');
      click('settings-title-art', 'On');
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      expect(writes.puts).toEqual([{ key: 'ui.title_art', scope: 'profile_device', value: true }]);
      await waitFor(() =>
        expect(note()).toBe('Applies only on this TV. Your other devices keep their own choice.'),
      );
    });

    it('is not optimistic: nothing changes until the server answered, and a failure keeps the value', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-title-art');
      let release!: () => void;
      writes.putGate = new Promise<void>((resolve) => (release = resolve));
      click('settings-title-art', 'Off');
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      expect(marked('settings-title-art')).toEqual(['On']);
      writes.putStatus = 500;
      await act(async () => release());
      const line = await screen.findByText(SAVE_FAILED);
      expect(line.closest('.settings-row')).toBe(rowBox('settings-title-art'));
      expect(failureLines()).toHaveLength(1);
      expect(marked('settings-title-art')).toEqual(['On']);
    });
  });

  describe('apply to all devices', () => {
    it('turned on writes the value in effect at the profile and leaves this TV’s own value', async () => {
      const { writes, layers } = await openSection({ device: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art')).toEqual(['Off']));
      click('settings-title-art-all', 'On');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      expect(writes.puts).toEqual([{ key: 'ui.title_art', scope: 'profile', value: false }]);
      expect(writes.deletes).toEqual([]);
      expect(layers.device['ui.title_art']).toBe(false);
      expect(marked('settings-title-art')).toEqual(['Off']);
      expect(note()).toBe(
        'Applies on every device of this profile. Changing it here changes it everywhere.',
      );
    });

    it('turned on from the server default writes that default at the profile', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-title-art');
      click('settings-title-art-all', 'On');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      expect(writes.puts).toEqual([{ key: 'ui.title_art', scope: 'profile', value: true }]);
    });

    it('turned off writes the value in effect at this TV first and then deletes the profile’s', async () => {
      const { writes, layers } = await openSection({ profile: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      click('settings-title-art-all', 'Off');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['Off']));
      expect(writes.order).toEqual(['PUT profile_device', 'DELETE profile']);
      expect(writes.puts).toEqual([{ key: 'ui.title_art', scope: 'profile_device', value: false }]);
      expect(writes.deletes).toEqual([{ key: 'ui.title_art', scope: 'profile' }]);
      expect(layers.profile['ui.title_art']).toBeUndefined();
      expect(layers.device['ui.title_art']).toBe(false);
      // The value stays what it was; only where it comes from changed.
      expect(marked('settings-title-art')).toEqual(['Off']);
      expect(note()).toBe('Applies only on this TV. Your other devices keep their own choice.');
    });

    it('turned off sends no delete when the write for this TV fails, and says so under its row', async () => {
      const { writes, layers } = await openSection({ profile: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      writes.putStatus = 500;
      click('settings-title-art-all', 'Off');
      const line = await screen.findByText(SAVE_FAILED);
      expect(line.closest('.settings-row')).toBe(rowBox('settings-title-art-all'));
      expect(writes.order).toEqual(['PUT profile_device']);
      expect(writes.deletes).toEqual([]);
      expect(layers.profile['ui.title_art']).toBe(false);
      expect(marked('settings-title-art-all')).toEqual(['On']);
    });

    it('says so under its row when the delete fails, and keeps what the server holds', async () => {
      const { writes } = await openSection({ profile: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      writes.deleteStatus = 500;
      click('settings-title-art-all', 'Off');
      const line = await screen.findByText(SAVE_FAILED);
      expect(line.closest('.settings-row')).toBe(rowBox('settings-title-art-all'));
      expect(writes.order).toEqual(['PUT profile_device', 'DELETE profile']);
      expect(marked('settings-title-art-all')).toEqual(['On']);
    });

    it('does nothing when the marked pill is pressed', async () => {
      const { writes } = await openSection({ profile: { 'ui.title_art': true } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(marked('settings-title-art-all')).toEqual(['On']));
      click('settings-title-art-all', 'On');
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(writes.order).toEqual([]);
      cleanup();
      const second = await openSection();
      await screen.findByTestId('settings-title-art');
      click('settings-title-art-all', 'Off');
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(second.writes.order).toEqual([]);
    });
  });

  describe('use the server’s default', () => {
    it('from the profile’s value deletes this TV’s and then the profile’s, and the row goes with the focus on the main row', async () => {
      const { writes, layers } = await openSection({
        profile: { 'ui.title_art': false },
        device: { 'ui.title_art': true },
      });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      // Right enters the rows, Down walks to the reset row.
      await press(KEY.right, KEY.down, KEY.down);
      await waitFor(() => expect(resetButton()).toHaveFocus());
      await press(KEY.enter);
      await waitFor(() => expect(resetButton()).toBeNull());
      expect(writes.order).toEqual(['DELETE profile_device', 'DELETE profile']);
      expect(writes.deletes).toEqual([
        { key: 'ui.title_art', scope: 'profile_device' },
        { key: 'ui.title_art', scope: 'profile' },
      ]);
      expect(writes.puts).toEqual([]);
      expect(layers.profile['ui.title_art']).toBeUndefined();
      expect(layers.device['ui.title_art']).toBeUndefined();
      expect(note()).toBe('Using the server’s default (On).'.replace('’', "'"));
      expect(marked('settings-title-art')).toEqual(['On']);
      await waitFor(() =>
        expect(row('settings-title-art')).toContainElement(document.activeElement as HTMLElement),
      );
    });

    it('counts a 404 of the first delete as done: the profile’s value alone is removed', async () => {
      const { writes } = await openSection({ profile: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(resetButton()).toBeNull());
      // Nothing was stored at this TV, so that delete answered 404 and the sequence went on.
      expect(writes.order).toEqual(['DELETE profile_device', 'DELETE profile']);
      expect(failureLines()).toHaveLength(0);
    });

    it('from this TV’s own value deletes only that', async () => {
      const { writes } = await openSection({ device: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(resetButton()).toBeNull());
      expect(writes.order).toEqual(['DELETE profile_device']);
      expect(marked('settings-title-art')).toEqual(['On']);
    });

    it('stops at a delete that fails, says so under its own row and keeps the row', async () => {
      const { writes } = await openSection({
        profile: { 'ui.title_art': false },
        device: { 'ui.title_art': true },
      });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      writes.deleteStatus = 500;
      fireEvent.click(resetButton()!);
      const line = await screen.findByText(SAVE_FAILED);
      expect(line.closest('.settings-row')).toBe(rowBox('settings-title-art-reset'));
      expect(writes.order).toEqual(['DELETE profile_device']);
      expect(resetButton()).toBeInTheDocument();
      expect(failureLines()).toHaveLength(1);
    });

    it('leaves the focus alone when the row goes while the focus is elsewhere', async () => {
      await openSection({ device: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      // The focus stays on the section list, as the pointer-driven reset does not move it.
      const nav = screen.getByRole('button', { name: 'Appearance' });
      await waitFor(() => expect(nav).toHaveFocus());
      fireEvent.click(resetButton()!);
      await waitFor(() => expect(resetButton()).toBeNull());
      expect(nav).toHaveFocus();
    });
  });

  describe('one write sequence at a time', () => {
    it('blocks a second press on any of the three rows while one runs', async () => {
      const { writes } = await openSection({ device: { 'ui.title_art': false } });
      await screen.findByTestId('settings-title-art');
      await waitFor(() => expect(resetButton()).toBeInTheDocument());
      let release!: () => void;
      writes.putGate = new Promise<void>((resolve) => (release = resolve));
      click('settings-title-art', 'On');
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      for (const id of ['settings-title-art', 'settings-title-art-all']) {
        expect(row(id)).toHaveAttribute('aria-busy', 'true');
      }
      expect(resetButton()).toHaveAttribute('aria-disabled', 'true');
      click('settings-title-art', 'Off');
      click('settings-title-art-all', 'On');
      fireEvent.click(resetButton()!);
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(writes.order).toEqual(['PUT profile_device']);
      await act(async () => release());
      await waitFor(() => expect(row('settings-title-art')).toHaveAttribute('aria-busy', 'false'));
      expect(writes.order).toEqual(['PUT profile_device']);
    });

    it('lets a new press through once the sequence has ended', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-title-art');
      click('settings-title-art', 'Off');
      await waitFor(() => expect(marked('settings-title-art')).toEqual(['Off']));
      click('settings-title-art', 'On');
      await waitFor(() => expect(writes.puts).toHaveLength(2));
    });

    it('clears an earlier failure line once a later sequence succeeds', async () => {
      const { writes } = await openSection();
      await screen.findByTestId('settings-title-art');
      writes.putStatus = 500;
      click('settings-title-art', 'Off');
      await screen.findByText(SAVE_FAILED);
      writes.putStatus = 200;
      click('settings-title-art', 'Off');
      await waitFor(() => expect(failureLines()).toHaveLength(0));
    });
  });

  describe('the pages follow the written value', () => {
    const heat = catalogItem({
      content_id: 'heat',
      title: 'Heat',
      year: 1995,
      logo_url: '/img/heat-logo.webp',
    });

    function Harness() {
      const titleArt = useTitleArtSetting();
      return (
        <>
          <Hero item={heat} />
          <TitleArtRow titleArt={titleArt} />
          <TitleArtAllDevicesRow titleArt={titleArt} />
        </>
      );
    }

    it('swaps the logo for the text name when the value is turned off, and back', async () => {
      const { writes } = serveLayeredSettings(server);
      renderWithSilo(<Harness />, { session: signedIn() });
      expect(await screen.findByTestId('hero-logo')).toHaveAttribute(
        'src',
        `${BASE_URL}/img/heat-logo.webp`,
      );
      click('settings-title-art', 'Off');
      expect(await screen.findByTestId('hero-title')).toHaveTextContent('Heat');
      expect(screen.queryByTestId('hero-logo')).toBeNull();
      click('settings-title-art', 'On');
      expect(await screen.findByTestId('hero-logo')).toBeInTheDocument();
      expect(writes.puts.map((put) => put.value)).toEqual([false, true]);
    });
  });
});

describe('the badges row', () => {
  const id = 'settings-badges';

  it('has its title, hint, profile scope line and On and Off pills', async () => {
    await openSection();
    await screen.findByTestId(id);
    expect(rowBox(id)).toHaveTextContent('Badges on posters');
    expect(rowBox(id)).toHaveTextContent(
      'Small labels on posters, such as 4K, Dolby Vision or a rating.',
    );
    expect(rowBox(id)).toHaveTextContent(PROFILE_SCOPE);
    expect(labels(id)).toEqual(['On', 'Off']);
  });

  it('has its title and hint in German', async () => {
    await openSection({ lang: 'de' });
    await screen.findByTestId(id);
    expect(rowBox(id)).toHaveTextContent('Kennzeichen auf Postern');
    expect(rowBox(id)).toHaveTextContent(
      'Kleine Kennzeichen auf Postern, etwa 4K, Dolby Vision oder eine Bewertung.',
    );
  });

  it.each([
    [true, 'On'],
    [false, 'Off'],
  ])('marks a stored %s, whatever the server’s default is', async (stored, pill) => {
    await openSection({
      profile: { 'ui.card_overlays_enabled': stored },
      serve: { overlayConfig: { enabled: !stored } },
    });
    await screen.findByTestId(id);
    await waitFor(() => expect(marked(id)).toEqual([pill]));
  });

  it.each([
    ['on', { enabled: true }, 'On'],
    ['off', { enabled: false }, 'Off'],
    ['not stated', { enabled: undefined }, 'On'],
  ])(
    'marks the server’s default when nothing is stored: %s',
    async (_name, overlayConfig, pill) => {
      await openSection({ serve: { overlayConfig } });
      await screen.findByTestId(id);
      await waitFor(() => expect(marked(id)).toEqual([pill]));
    },
  );

  it('marks the registry’s On when the overlay defaults cannot be read', async () => {
    await openSection({ serve: { overlayConfig: 'fail' } });
    await screen.findByTestId(id);
    await waitFor(() => expect(marked(id)).toEqual(['On']));
  });

  it('marks no pill while the overlay defaults have not answered and nothing is stored', async () => {
    let release!: () => void;
    const overlayGate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = await openSection({
      serve: { overlayGate, overlayConfig: { enabled: false } },
    });
    await screen.findByTestId(id);
    await waitFor(() => expect(calls.overlayConfig.length).toBeGreaterThan(0));
    expect(marked(id)).toEqual([]);
    await act(async () => release());
    await waitFor(() => expect(marked(id)).toEqual(['Off']));
  });

  it('marks no pill while the profile’s settings have not answered, then the stored value', async () => {
    let release!: () => void;
    const effectiveGate = new Promise<void>((resolve) => (release = resolve));
    const { calls } = await openSection({
      profile: { 'ui.card_overlays_enabled': false },
      serve: { effectiveGate, overlayConfig: { enabled: true } },
    });
    await screen.findByTestId(id);
    await waitFor(() => expect(calls.overlayConfig.length).toBeGreaterThan(0));
    await waitFor(() => expect(calls.effective.length).toBeGreaterThan(0));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(marked(id)).toEqual([]);
    await act(async () => release());
    await waitFor(() => expect(marked(id)).toEqual(['Off']));
  });

  it('writes the picked value at the profile, without a delete, and marks it', async () => {
    const { writes } = await openSection();
    await screen.findByTestId(id);
    click(id, 'Off');
    await waitFor(() => expect(marked(id)).toEqual(['Off']));
    expect(writes.puts).toEqual([
      { key: 'ui.card_overlays_enabled', scope: 'profile', value: false },
    ]);
    expect(writes.deletes).toEqual([]);
    click(id, 'On');
    await waitFor(() => expect(marked(id)).toEqual(['On']));
    expect(writes.puts[1]).toEqual({
      key: 'ui.card_overlays_enabled',
      scope: 'profile',
      value: true,
    });
  });

  it('keeps the shown value and says so when the write fails', async () => {
    const { writes } = await openSection({ serve: { overlayConfig: { enabled: false } } });
    await screen.findByTestId(id);
    await waitFor(() => expect(marked(id)).toEqual(['Off']));
    writes.putStatus = 500;
    click(id, 'On');
    const line = await screen.findByText(SAVE_FAILED);
    expect(line.closest('.settings-row')).toBe(rowBox(id));
    expect(marked(id)).toEqual(['Off']);
  });
});

describe('the date and time preview', () => {
  const NOW = new Date(2026, 11, 22, 15, 26);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  /** Puts the local time 13 hours ahead of UTC. `process.env.TZ` would not reach a worker thread. */
  function liveInAuckland() {
    for (const part of ['FullYear', 'Month', 'Date', 'Hours', 'Minutes'] as const) {
      vi.spyOn(Date.prototype, `get${part}`).mockImplementation(function (this: Date) {
        return new Date(this.getTime() + 13 * 3600_000)[`getUTC${part}`]();
      });
    }
  }
  const preview = () => screen.getByTestId('settings-datetime-preview').textContent;

  it.each([
    ['auto', 'auto', 'Preview: Dec 22, 2026 · 3:26 PM'],
    ['DD/MM/YYYY', 'auto', 'Preview: 22 Dec 2026 · 3:26 PM'],
    ['MM/DD/YYYY', 'auto', 'Preview: Dec 22, 2026 · 3:26 PM'],
    ['YYYY-MM-DD', 'auto', 'Preview: 2026-12-22 · 3:26 PM'],
    ['auto', '12h', 'Preview: Dec 22, 2026 · 3:26 PM'],
    ['auto', '24h', 'Preview: Dec 22, 2026 · 15:26'],
    ['YYYY-MM-DD', '24h', 'Preview: 2026-12-22 · 15:26'],
  ])('shows %s with %s in English as “%s”', async (date, time, text) => {
    await openSection({ profile: { 'ui.date_format': date, 'ui.time_format': time } });
    await screen.findByTestId('settings-datetime-preview');
    await waitFor(() => expect(preview()).toBe(text));
  });

  it.each([
    ['auto', 'auto', 'Vorschau: 22. Dez. 2026 · 15:26'],
    ['YYYY-MM-DD', 'auto', 'Vorschau: 2026-12-22 · 15:26'],
    ['DD/MM/YYYY', '12h', 'Vorschau: 22. Dez. 2026 · 3:26 PM'],
  ])('shows %s with %s in German as “%s”', async (date, time, text) => {
    await openSection({
      lang: 'de',
      profile: { 'ui.date_format': date, 'ui.time_format': time },
    });
    await screen.findByTestId('settings-datetime-preview');
    await waitFor(() => expect(preview()).toBe(text));
  });

  it('stands in the date format’s row, before its pills, and is no stop for the focus', async () => {
    await openSection();
    const line = await screen.findByTestId('settings-datetime-preview');
    expect(rowBox('settings-date-format')).toContainElement(line);
    expect(rowBox('settings-time-format')).not.toContainElement(line);
    expect(
      line.compareDocumentPosition(row('settings-date-format')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(line.closest('[data-focus-key]')).toBeNull();
  });

  it('shows the local day and year, not the UTC ones', async () => {
    liveInAuckland();
    // 20:00 UTC on New Year's Eve is 09:00 on January 1 there.
    vi.setSystemTime(new Date('2026-12-31T20:00:00.000Z'));
    await openSection({ profile: { 'ui.date_format': 'YYYY-MM-DD' } });
    await screen.findByTestId('settings-datetime-preview');
    await waitFor(() => expect(preview()).toBe('Preview: 2027-01-01 · 9:00 AM'));
  });

  it('changes after a write went through', async () => {
    await openSection();
    await screen.findByTestId('settings-datetime-preview');
    expect(preview()).toBe('Preview: Dec 22, 2026 · 3:26 PM');
    click('settings-date-format', 'YYYY-MM-DD');
    await waitFor(() => expect(preview()).toBe('Preview: 2026-12-22 · 3:26 PM'));
    click('settings-time-format', '24-hour');
    await waitFor(() => expect(preview()).toBe('Preview: 2026-12-22 · 15:26'));
  });

  it('stays as it was after a write that failed', async () => {
    const { writes } = await openSection();
    await screen.findByTestId('settings-datetime-preview');
    writes.putStatus = 500;
    click('settings-date-format', 'YYYY-MM-DD');
    click('settings-time-format', '24-hour');
    await waitFor(() => expect(failureLines().length).toBeGreaterThan(0));
    expect(preview()).toBe('Preview: Dec 22, 2026 · 3:26 PM');
  });

  it('is read once, when the section opens, and does not tick', async () => {
    await openSection();
    await screen.findByTestId('settings-datetime-preview');
    // Half an hour on, inside the session's lifetime.
    vi.setSystemTime(new Date(2026, 11, 22, 15, 56));
    click('settings-date-format', 'DD/MM/YYYY');
    await waitFor(() => expect(preview()).toBe('Preview: 22 Dec 2026 · 3:26 PM'));
  });
});
