import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import { serveSettingWrites, serveSettings } from '../../test/settingsFixtures';
import { PROFILE_SETTINGS } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';
import { launchProps } from '../../test/launchFixtures';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  window.localStorage.clear();
});

const SECTION = 'Language & Subtitles';
const SAVE_FAILED = 'This setting could not be saved. Try again.';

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

interface Serve {
  values?: Record<string, unknown>;
  sources?: Record<string, string>;
  suggested?: Record<string, string[]>;
  lang?: 'de' | 'en';
  manifestRevision?: number;
  onBack?: () => void;
}

/** Opens the screen on the Language & Subtitles section against a server that stores what is written. */
async function openSection(options: Serve = {}) {
  const stored: Record<string, unknown> = { ...options.values };
  const calls = serveSettings(server, {
    values: stored,
    sources: options.sources,
    suggested: options.suggested,
    manifestRevision: options.manifestRevision,
  });
  const writes = serveSettingWrites(server, stored);
  const view = renderWithSilo(
    <SettingsScreen onBack={options.onBack ?? (() => undefined)} {...launchProps()} />,
    {
      lang: options.lang,
      session: signedIn(),
    },
  );
  const nav = await screen.findByRole('button', {
    name: options.lang === 'de' ? 'Sprache & Untertitel' : SECTION,
  });
  await selectSection(nav);
  // The rows of the server's keys come with the capabilities.
  await screen.findByTestId('settings-subtitle-mode');
  return { stored, calls, writes, ...view };
}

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

interface LanguageCase {
  name: string;
  id: string;
  key: keyof typeof PROFILE_SETTINGS;
  title: string;
  hint: string;
  /** The special choices in the dialog, in order, with what each writes. */
  specials: { label: string; value: string | null }[];
  /** A stored value and the choice shown for it. */
  shown: [unknown, string][];
  device: boolean;
}

const CASES: LanguageCase[] = [
  {
    name: 'spoken language',
    id: 'settings-audio-language',
    key: 'playback.audio_language',
    title: 'Spoken language',
    hint: 'Which spoken language plays first when a title has several. Original language is the one each title was made in.',
    specials: [{ label: 'Original language', value: null }],
    shown: [
      [null, 'Original language'],
      ['de', 'German'],
      ['pt-BR', 'Portuguese (Brazil)'],
      ['x-silo-original', 'Original language'],
      ['original', 'Original language'],
      ['ORIGINAL', 'Original language'],
      ['', 'Original language'],
    ],
    device: true,
  },
  {
    name: 'metadata language',
    id: 'settings-metadata-language',
    key: 'catalog.metadata_language',
    title: 'Metadata language',
    hint: 'The preferred language for titles, descriptions and artwork, where the server has it.',
    specials: [
      { label: 'Library default', value: null },
      { label: 'Original language', value: 'x-silo-original' },
    ],
    shown: [
      [null, 'Library default'],
      ['fr', 'French'],
      ['x-silo-original', 'Original language'],
    ],
    device: false,
  },
  {
    name: 'subtitle language',
    id: 'settings-subtitle-language',
    key: 'playback.subtitle_language',
    title: 'Subtitle language',
    hint: 'The language subtitles start in, or none to leave them off by default.',
    specials: [{ label: 'None', value: null }],
    shown: [
      [null, 'None'],
      ['', 'None'],
      ['de', 'German'],
    ],
    device: true,
  },
];

describe.each(CASES)('Language row: $name', (c) => {
  const value = () => screen.getByTestId(`${c.id}-value`);
  const dialog = () => screen.getByRole('dialog', { name: c.title });
  const option = (name: string) => within(dialog()).getByRole('radio', { name });
  const labels = () =>
    within(dialog())
      .getAllByRole('radio')
      .map((radio) => radio.textContent);
  const checked = () =>
    within(dialog())
      .getAllByRole('radio')
      .filter((radio) => radio.getAttribute('aria-checked') === 'true')
      .map((radio) => radio.textContent);
  const openDialog = async () => {
    fireEvent.click(screen.getByTestId(c.id));
    await screen.findByRole('dialog', { name: c.title });
  };

  /** Enters the rows and walks Down to this row, the way the remote does. */
  const toRow = async () => {
    await pressKey(KEY.right);
    for (let i = 0; i < 8 && document.activeElement !== screen.getByTestId(c.id); i += 1) {
      await pressKey(KEY.down);
    }
    await waitFor(() => expect(screen.getByTestId(c.id)).toHaveFocus());
  };

  it('shows the title, the current choice, the hint and the scope line', async () => {
    await openSection();
    const entry = screen.getByTestId(c.id);
    expect(entry).toHaveTextContent(c.title);
    expect(value()).toHaveTextContent(c.specials[0]!.label);
    expect(entry.closest('.settings-row')).toHaveTextContent(c.hint);
    expect(entry.closest('.settings-row')).toHaveTextContent(
      'Applies to this profile on all devices',
    );
  });

  it.each(c.shown)('shows a stored %j as %s', async (stored, label) => {
    await openSection({ values: { [c.key]: stored } });
    await waitFor(() => expect(value()).toHaveTextContent(label));
    await openDialog();
    expect(checked()).toEqual([label]);
  });

  it('lists the special choices first, then the languages sorted by name', async () => {
    await openSection();
    await openDialog();
    const list = labels();
    expect(list.slice(0, c.specials.length)).toEqual(c.specials.map((special) => special.label));
    const languages = list.slice(c.specials.length);
    expect(languages).toHaveLength(46);
    expect(languages.slice(0, 3)).toEqual(['Arabic', 'Bengali', 'Bulgarian']);
    expect(languages).toEqual([...languages].sort((a, b) => a.localeCompare(b, 'en')));
    // The keyword is no language.
    expect(list.filter((label) => label === 'Original language')).toHaveLength(
      c.specials.filter((special) => special.label === 'Original language').length,
    );
  });

  it('names and sorts the languages in German', async () => {
    await openSection({ lang: 'de' });
    fireEvent.click(screen.getByTestId(c.id));
    const german = await screen.findByRole('dialog');
    const list = within(german)
      .getAllByRole('radio')
      .map((radio) => radio.textContent!);
    const languages = list.slice(c.specials.length);
    expect(languages.slice(0, 3)).toEqual(['Arabisch', 'Bengalisch', 'Bulgarisch']);
    expect(languages).toEqual([...languages].sort((a, b) => a.localeCompare(b, 'de')));
    expect(languages.indexOf('Dänisch')).toBeLessThan(languages.indexOf('Deutsch'));
  });

  it('opens on the current choice', async () => {
    await openSection({ values: { [c.key]: 'fr' } });
    await waitFor(() => expect(value()).toHaveTextContent('French'));
    await openDialog();
    await waitFor(() => expect(option('French')).toHaveFocus());
  });

  it('opens on the first special choice when nothing is stored', async () => {
    await openSection();
    await openDialog();
    await waitFor(() => expect(option(c.specials[0]!.label)).toHaveFocus());
  });

  it.each(c.specials.map((special) => [special.label, special.value] as const))(
    'writes %s as exactly %j at the profile',
    async (label, written) => {
      const { writes } = await openSection({ values: { [c.key]: 'fr' } });
      await waitFor(() => expect(value()).toHaveTextContent('French'));
      await openDialog();
      fireEvent.click(option(label));
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      expect(writes.puts).toEqual([{ key: c.key, scope: 'profile', value: written }]);
      await waitFor(() => expect(value()).toHaveTextContent(label));
    },
  );

  it('writes a language as its tag, closes the dialog and keeps the focus on the row', async () => {
    const { writes } = await openSection();
    await toRow();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: c.title });
    fireEvent.click(option('Portuguese (Brazil)'));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts).toEqual([{ key: c.key, scope: 'profile', value: 'pt-BR' }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByTestId(c.id)).toHaveFocus());
    await waitFor(() => expect(value()).toHaveTextContent('Portuguese (Brazil)'));
  });

  it(
    c.device
      ? 'drops this TV’s own value after the save when that was the effective one'
      : 'never deletes at this TV, even when a value there is the effective one',
    async () => {
      const { writes } = await openSection({
        values: { [c.key]: 'fr' },
        sources: { [c.key]: 'profile_device' },
      });
      await waitFor(() => expect(value()).toHaveTextContent('French'));
      await openDialog();
      fireEvent.click(option('German'));
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      if (c.device) await waitFor(() => expect(writes.deletes).toHaveLength(1));
      await waitFor(() => expect(value()).toHaveTextContent('German'));
      expect(writes.deletes).toEqual(c.device ? [{ key: c.key, scope: 'profile_device' }] : []);
    },
  );

  it('leaves this TV’s value alone when the profile’s was the effective one', async () => {
    const { writes } = await openSection({ values: { [c.key]: 'fr' } });
    await waitFor(() => expect(value()).toHaveTextContent('French'));
    await openDialog();
    fireEvent.click(option('German'));
    await waitFor(() => expect(value()).toHaveTextContent('German'));
    expect(writes.deletes).toEqual([]);
  });

  it('keeps the value and shows the failure line when the write fails', async () => {
    const { writes } = await openSection();
    writes.putStatus = 500;
    await openDialog();
    fireEvent.click(option('German'));
    const line = await screen.findByText(SAVE_FAILED);
    expect(line.closest('.settings-row')).toContainElement(screen.getByTestId(c.id));
    expect(value()).toHaveTextContent(c.specials[0]!.label);
  });

  it('marks the row busy and does not open while its write runs', async () => {
    const { writes } = await openSection();
    writes.putGate = new Promise<void>(() => undefined);
    await openDialog();
    fireEvent.click(option('German'));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId(c.id)).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByTestId(c.id));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(value()).toHaveTextContent(c.specials[0]!.label);
  });

  it('closes on Back without a request, without leaving the screen, and returns the focus to the row', async () => {
    const onBack = vi.fn();
    const { writes } = await openSection({ onBack });
    await toRow();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: c.title });
    await pressKey(KEY.down);
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByTestId(c.id)).toHaveFocus());
    expect(writes.puts).toEqual([]);
    expect(writes.deletes).toEqual([]);
    expect(onBack).not.toHaveBeenCalled();
    expect(value()).toHaveTextContent(c.specials[0]!.label);
  });

  it('keeps the focus in the open list: Left, Right and the presses past its ends move nothing', async () => {
    await openSection({ values: { [c.key]: 'vi' } });
    await waitFor(() => expect(value()).toHaveTextContent('Vietnamese'));
    await toRow();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: c.title });
    // The last language of the list.
    await waitFor(() => expect(option('Vietnamese')).toHaveFocus());
    for (const key of [KEY.down, KEY.left, KEY.right]) {
      await pressKey(key);
      expect(option('Vietnamese')).toHaveFocus();
    }
    await pressKey(KEY.up);
    expect(option(labels().at(-2)!)).toHaveFocus();
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.getByTestId(c.id)).toHaveFocus());
  });

  it('holds on the first choice: Up, Left and Right move nothing, Down moves by one', async () => {
    await openSection();
    await toRow();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: c.title });
    const [first, second] = labels();
    await waitFor(() => expect(option(first!)).toHaveFocus());
    for (const key of [KEY.up, KEY.left, KEY.right]) {
      await pressKey(key);
      expect(option(first!)).toHaveFocus();
    }
    await pressKey(KEY.down);
    expect(option(second!)).toHaveFocus();
  });

  it('is hidden when the server does not know the key', async () => {
    await introducedAt(c.key, 99, async () => {
      const { stored } = await openSection();
      expect(stored).toEqual({});
      expect(screen.queryByTestId(c.id)).toBeNull();
    });
  });

  it('adds a stored language the list lacks, marked as the current one', async () => {
    await openSection({ values: { [c.key]: 'ca' } });
    await waitFor(() => expect(value()).toHaveTextContent('Catalan'));
    await openDialog();
    expect(labels()).toHaveLength(c.specials.length + 47);
    expect(checked()).toEqual(['Catalan']);
  });

  it('lists a stored alias once, under its own spelling', async () => {
    const { writes } = await openSection({ values: { [c.key]: 'eng' } });
    await waitFor(() => expect(value()).toHaveTextContent('English'));
    await openDialog();
    expect(labels()).toHaveLength(c.specials.length + 46);
    expect(checked()).toEqual(['English']);
    fireEvent.click(option('English'));
    await waitFor(() =>
      expect(writes.puts).toEqual([{ key: c.key, scope: 'profile', value: 'eng' }]),
    );
  });

  it('leaves out the nine variants on a server below revision 8, and lists them from 8', async () => {
    await openSection({ manifestRevision: 7 });
    await openDialog();
    expect(labels()).toHaveLength(c.specials.length + 37);
    expect(labels()).not.toContain('Portuguese (Brazil)');
    expect(labels()).not.toContain('Chinese (Simplified)');
    expect(labels()).toContain('Chinese');
  });

  it('lists the nine variants from revision 8', async () => {
    await openSection({ manifestRevision: 8 });
    await openDialog();
    expect(labels()).toHaveLength(c.specials.length + 46);
    expect(labels()).toContain('Portuguese (Brazil)');
    expect(labels()).toContain('Spanish (Latin America)');
  });
});

describe('Language row: the server’s suggestions', () => {
  const dialogLabels = () =>
    within(screen.getByRole('dialog'))
      .getAllByRole('radio')
      .map((radio) => radio.textContent);

  it('join the metadata language list, without a duplicate of a listed language', async () => {
    await openSection({
      suggested: { 'catalog.metadata_language': ['ca', 'en', 'x-silo-original'] },
    });
    fireEvent.click(screen.getByTestId('settings-metadata-language'));
    await screen.findByRole('dialog');
    const list = dialogLabels();
    expect(list).toHaveLength(2 + 47);
    expect(list.filter((label) => label === 'Catalan')).toHaveLength(1);
    expect(list.filter((label) => label === 'English')).toHaveLength(1);
    expect(list.filter((label) => label === 'Original language')).toHaveLength(1);
  });

  it.each(['settings-audio-language', 'settings-subtitle-language'])(
    'are ignored by %s',
    async (id) => {
      await openSection({
        suggested: {
          'playback.audio_language': ['ca'],
          'playback.subtitle_language': ['ca'],
        },
      });
      fireEvent.click(screen.getByTestId(id));
      await screen.findByRole('dialog');
      expect(dialogLabels()).not.toContain('Catalan');
      expect(dialogLabels()).toHaveLength(1 + 46);
    },
  );
});

describe('Language & Subtitles section', () => {
  it('lists the two groups under their headings, the rows in order', async () => {
    await openSection();
    const pane = screen.getByTestId('settings-pane-language');
    const order = Array.from(
      pane.querySelectorAll('.settings-group, .settings-row > [data-testid]'),
    ).map((el) => el.getAttribute('data-testid') ?? el.textContent);
    expect(order).toEqual([
      'Language',
      'settings-language',
      'settings-audio-language',
      'settings-metadata-language',
      'settings-language-exceptions',
      'Subtitles',
      'settings-subtitle-language',
      'settings-subtitle-mode',
      'settings-forced-subtitles',
      'settings-subtitles',
    ]);
  });

  it('names the groups in German', async () => {
    await openSection({ lang: 'de' });
    const headings = Array.from(
      screen.getByTestId('settings-pane-language').querySelectorAll('.settings-group'),
    ).map((el) => el.textContent);
    expect(headings).toEqual(['Sprache', 'Untertitel']);
  });

  it('walks every row with Up and Down in that order, and back', async () => {
    await openSection();
    await pressKey(KEY.right);
    const ids = [
      'settings-language',
      'settings-audio-language',
      'settings-metadata-language',
      'settings-language-exceptions',
      'settings-subtitle-language',
      'settings-subtitle-mode',
      'settings-forced-subtitles',
      'settings-subtitles',
    ];
    const focusedRow = () =>
      ids.find((id) =>
        screen.getByTestId(id).contains(document.activeElement)
          ? true
          : screen.getByTestId(id) === document.activeElement,
      );
    for (const [index, id] of ids.entries()) {
      await waitFor(() => expect(focusedRow()).toBe(id));
      if (index < ids.length - 1) await pressKey(KEY.down);
    }
    for (const id of ids.slice(0, -1).reverse()) {
      await pressKey(KEY.up);
      await waitFor(() => expect(focusedRow()).toBe(id));
    }
  });

  it('keeps a group’s heading on its first shown row', async () => {
    await introducedAt('playback.subtitle_language', 99, async () => {
      await openSection();
      const heading = screen.getByText('Subtitles', { selector: '.settings-group' });
      expect(heading.closest('.settings-row')).toContainElement(
        screen.getByTestId('settings-subtitle-mode'),
      );
    });
  });

  it('opens the spoken language list by keyboard and writes with OK', async () => {
    const { writes } = await openSection();
    await pressKey(KEY.right);
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByTestId('settings-audio-language')).toHaveFocus());
    await pressKey(KEY.enter);
    const dialog = await screen.findByRole('dialog', { name: 'Spoken language' });
    await waitFor(() =>
      expect(within(dialog).getByRole('radio', { name: 'Original language' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts).toEqual([
      { key: 'playback.audio_language', scope: 'profile', value: 'ar' },
    ]);
    await waitFor(() => expect(screen.getByTestId('settings-audio-language')).toHaveFocus());
  });
});

describe('Language rows: stored values and names', () => {
  const ROWS = [
    ['settings-audio-language', 'playback.audio_language', 'Original language'],
    ['settings-metadata-language', 'catalog.metadata_language', 'Library default'],
    ['settings-subtitle-language', 'playback.subtitle_language', 'None'],
  ] as const;
  const checkedIn = () =>
    within(screen.getByRole('dialog'))
      .getAllByRole('radio')
      .filter((radio) => radio.getAttribute('aria-checked') === 'true')
      .map((radio) => radio.textContent);

  it.each(ROWS)('%s counts a stored value of only spaces as unset', async (id, key, special) => {
    await openSection({ values: { [key]: '   ' } });
    await waitFor(() => expect(screen.getByTestId(`${id}-value`)).toHaveTextContent(special));
    fireEvent.click(screen.getByTestId(id));
    await screen.findByRole('dialog');
    expect(checkedIn()).toEqual([special]);
  });

  it.each(['original', 'X-Silo-Original'])(
    'does not take a stored %s for the metadata row’s Original language',
    async (stored) => {
      await openSection({ values: { 'catalog.metadata_language': stored } });
      await waitFor(() =>
        expect(screen.getByTestId('settings-metadata-language-value')).toHaveTextContent(
          stored.toUpperCase(),
        ),
      );
      fireEvent.click(screen.getByTestId('settings-metadata-language'));
      await screen.findByRole('dialog');
      expect(checkedIn()).toEqual([stored.toUpperCase()]);
    },
  );

  it.each([
    ['en', 'French'],
    ['de', 'Französisch'],
  ] as const)('names a stored fr in the app language (%s)', async (lang, name) => {
    await openSection({ lang, values: { 'playback.subtitle_language': 'fr' } });
    await waitFor(() =>
      expect(screen.getByTestId('settings-subtitle-language-value')).toHaveTextContent(name),
    );
  });

  it('puts the behavior pills in the order Auto, Always on, Off and the forced pills On, Off', async () => {
    await openSection();
    const labels = (id: string) =>
      within(screen.getByTestId(id))
        .getAllByRole('radio')
        .map((radio) => radio.textContent);
    expect(labels('settings-subtitle-mode')).toEqual(['Auto', 'Always on', 'Off']);
    expect(labels('settings-forced-subtitles')).toEqual(['On', 'Off']);
  });

  it('gives the behavior and the forced row each their own title and hint', async () => {
    await openSection();
    const text = (id: string) => screen.getByTestId(id).closest('.settings-row')!.textContent;
    expect(text('settings-subtitle-mode')).toContain('Subtitle behavior');
    expect(text('settings-subtitle-mode')).toContain('When subtitles appear.');
    expect(text('settings-subtitle-mode')).not.toContain('forced');
    expect(text('settings-forced-subtitles')).toContain('Show forced subtitles');
    expect(text('settings-forced-subtitles')).toContain('Shows subtitles for foreign-language');
    expect(text('settings-forced-subtitles')).not.toContain('Subtitle behavior');
  });
});
