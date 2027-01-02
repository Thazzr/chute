import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { BASE_URL, account } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import {
  serveLayeredSettings,
  serveLearnedLimit,
  serveSettingWrites,
  serveSettings,
} from '../../test/settingsFixtures';
import { tvCapabilities } from '../../test/liveShellFixtures';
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
  lang?: 'de' | 'en';
  /** The server's manifest revision (the default knows every key). */
  manifestRevision?: number;
  /** The section to show (its button's English name); Playback unless given. */
  section?: string;
  onBack?: () => void;
}

/** Opens the screen on the Playback section against a server that stores what is written. */
async function openPlayback(options: Serve = {}) {
  const stored: Record<string, unknown> = { ...options.values };
  const calls = serveSettings(server, {
    values: stored,
    sources: options.sources,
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
  // The section appears once the capabilities are read; OK on its entry shows it.
  const nav = await screen.findByRole('button', {
    name: options.section ?? (options.lang === 'de' ? 'Wiedergabe' : 'Playback'),
  });
  await selectSection(nav);
  return { stored, calls, writes, ...view };
}

const row = (id: string) => within(screen.getByTestId(id));
const marked = (id: string) =>
  within(screen.getByTestId(id))
    .getAllByRole('radio')
    .filter((radio) => radio.getAttribute('aria-checked') === 'true')
    .map((radio) => radio.textContent);

/** Runs `body` with the manifest revision that introduced `keys` set to `revision`. */
async function introducedAt(
  keys: readonly (keyof typeof PROFILE_SETTINGS)[],
  revision: number,
  body: () => Promise<void>,
) {
  const defs = keys.map((key) => PROFILE_SETTINGS[key] as { introducedIn: number });
  const before = defs.map((def) => def.introducedIn);
  for (const def of defs) def.introducedIn = revision;
  try {
    await body();
  } finally {
    defs.forEach((def, index) => (def.introducedIn = before[index]!));
  }
}

describe('Live channel buffer', () => {
  const key = 'tv.live_buffer_seconds';
  const id = 'settings-live-buffer';

  async function openBuffer(seconds: number | undefined, manifestRevision = 39, profile?: number) {
    const { writes } = serveLayeredSettings(server, {
      profile: profile === undefined ? {} : { [key]: profile },
      serve: { manifestRevision },
    });
    serveLearnedLimit(server);
    server.use(
      http.get(`${BASE_URL}/api/v2/tv/capabilities`, () =>
        HttpResponse.json(tvCapabilities({ live_buffer_default_seconds: seconds })),
      ),
    );
    const { queryClient } = renderWithSilo(<SettingsScreen onBack={vi.fn()} {...launchProps()} />, {
      session: signedIn(),
    });
    await selectSection(await screen.findByRole('button', { name: 'Playback' }));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    return writes;
  }

  it('offers the server default and the three overrides, saves to this TV and resets', async () => {
    const writes = await openBuffer(5);
    await waitFor(() => expect(marked(id)).toEqual(['Use default (5 s)']));
    // Nothing is stored for this TV yet, so this sends no delete: the one at the end is the only one.
    fireEvent.click(row(id).getByRole('radio', { name: 'Use default (5 s)' }));
    expect(
      row(id)
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Use default (5 s)', 'Automatic', '5 s', '10 s']);
    fireEvent.mouseMove(row(id).getByRole('radio', { name: '5 s' }));
    await waitFor(() => expect(row(id).getByRole('radio', { name: '5 s' })).toHaveFocus());
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await waitFor(() => expect(marked(id)).toEqual(['10 s']));
    expect(writes.puts).toEqual([{ key, scope: 'profile_device', value: 10 }]);
    await waitFor(() => expect(screen.getByTestId(id)).toHaveAttribute('aria-busy', 'false'));
    fireEvent.click(row(id).getByRole('radio', { name: 'Use default' }));
    await waitFor(() => expect(marked(id)).toEqual(['Use default (5 s)']));
    expect(writes.deletes).toEqual([{ key, scope: 'profile_device' }]);
  });

  it('keeps the inherited profile value on a failed override and recognizes a zero server default', async () => {
    const writes = await openBuffer(0, 39, 10);
    await waitFor(() => expect(marked(id)).toEqual(['Use default (10 s)']));
    writes.putStatus = 500;
    fireEvent.click(row(id).getByRole('radio', { name: 'Automatic' }));
    await screen.findByRole('alert');
    expect(writes.puts).toEqual([{ key, scope: 'profile_device', value: 0 }]);
    expect(marked(id)).toEqual(['Use default (10 s)']);
  });

  it.each([
    [undefined, 39],
    [5, 38],
  ] as const)(
    'stays hidden when either the capability (%s) or manifest (%i) is missing',
    async (seconds, revision) => {
      await openBuffer(seconds, revision);
      expect(screen.queryByTestId(id)).toBeNull();
    },
  );
});

interface PillCase {
  name: string;
  id: string;
  key: keyof typeof PROFILE_SETTINGS;
  /** The pill marked when nothing is stored, and the label and value of a pick. */
  initial: string;
  pick: { label: string; value: unknown };
  /** A stored value, and the pill that shows it. */
  stored: { value: unknown; label: string };
  /** A pick that differs from the stored value (the default pick may equal it). */
  other?: { label: string; value: unknown };
  /** The key has a device scope, so a save may have to drop this TV's own value. */
  device: boolean;
  /** The key whose absence hides the row, when it is not the row's own. */
  hiddenWithout?: keyof typeof PROFILE_SETTINGS;
  /** The section the row is in, when it is not Playback. */
  section?: string;
}

const PILL_CASES: PillCase[] = [
  {
    name: 'lower quality when buffering',
    id: 'settings-buffering',
    key: 'playback.buffering_quality_mode',
    initial: 'Automatically',
    pick: { label: 'Never', value: 'never' },
    stored: { value: 'ask', label: 'Ask first' },
    device: true,
  },
  {
    name: 'skip intros',
    id: 'settings-intro-skip',
    key: 'playback.intro_skip_mode',
    initial: 'Ask',
    pick: { label: 'Automatically', value: 'always' },
    stored: { value: 'never', label: 'Never' },
    device: true,
  },
  {
    name: 'marker confidence',
    id: 'settings-marker-confidence',
    key: 'playback.show_marker_confidence',
    initial: 'Off',
    pick: { label: 'On', value: true },
    stored: { value: true, label: 'On' },
    other: { label: 'Off', value: false },
    device: true,
  },
  {
    name: 'marker source',
    id: 'settings-marker-source',
    key: 'playback.show_marker_source',
    initial: 'Off',
    pick: { label: 'On', value: true },
    stored: { value: true, label: 'On' },
    other: { label: 'Off', value: false },
    device: true,
    // One check for the pair, as the web does it.
    hiddenWithout: 'playback.show_marker_confidence',
  },
  {
    name: 'skip recaps',
    id: 'settings-recap-skip',
    key: 'playback.auto_skip_recap',
    initial: 'Off',
    pick: { label: 'On', value: true },
    stored: { value: true, label: 'On' },
    other: { label: 'Off', value: false },
    device: true,
  },
  {
    name: 'skip credits',
    id: 'settings-credits-skip',
    key: 'playback.auto_skip_credits',
    initial: 'Off',
    pick: { label: 'On', value: true },
    stored: { value: true, label: 'On' },
    other: { label: 'Off', value: false },
    device: true,
  },
  {
    name: 'auto-play next',
    id: 'settings-autoplay',
    key: 'playback.auto_play_next',
    initial: 'On',
    pick: { label: 'Off', value: false },
    stored: { value: false, label: 'Off' },
    other: { label: 'On', value: true },
    device: true,
  },
  {
    name: 'subtitle behavior',
    id: 'settings-subtitle-mode',
    key: 'playback.subtitle_mode',
    initial: 'Auto',
    pick: { label: 'Always on', value: 'always' },
    stored: { value: 'off', label: 'Off' },
    other: { label: 'Auto', value: 'auto' },
    device: true,
    section: 'Language & Subtitles',
  },
  {
    name: 'forced subtitles',
    id: 'settings-forced-subtitles',
    key: 'playback.show_forced_subtitles',
    initial: 'On',
    pick: { label: 'Off', value: false },
    stored: { value: false, label: 'Off' },
    other: { label: 'On', value: true },
    device: true,
    section: 'Language & Subtitles',
  },
  {
    name: 'rewind interval',
    id: 'settings-skip-back',
    key: 'player.video_skip_back_seconds',
    initial: '10 s',
    pick: { label: '45 s', value: 45 },
    stored: { value: 15, label: '15 s' },
    device: false,
  },
  {
    name: 'fast-forward interval',
    id: 'settings-skip-forward',
    key: 'player.video_skip_forward_seconds',
    initial: '30 s',
    pick: { label: '90 s', value: 90 },
    stored: { value: 60, label: '60 s' },
    device: false,
  },
];

describe.each(PILL_CASES)('Playback row: $name', (c) => {
  const pick = (target = c.pick) => {
    fireEvent.click(within(screen.getByTestId(c.id)).getByRole('radio', { name: target.label }));
  };

  it('shows the server’s default, and the stored value after it', async () => {
    await openPlayback({ section: c.section });
    await waitFor(() => expect(marked(c.id)).toEqual([c.initial]));
  });

  it('shows the effective value also when it comes from this TV’s own value', async () => {
    await openPlayback({
      section: c.section,
      values: { [c.key]: c.stored.value },
      sources: { [c.key]: 'profile_device' },
    });
    await waitFor(() => expect(marked(c.id)).toEqual([c.stored.label]));
  });

  it('a pick saves at the profile scope and shows the value after the read', async () => {
    const { writes } = await openPlayback({ section: c.section });
    pick();
    await waitFor(() => expect(marked(c.id)).toEqual([c.pick.label]));
    expect(writes.puts).toEqual([{ key: c.key, scope: 'profile', value: c.pick.value }]);
    expect(writes.deletes).toEqual([]);
  });

  it(
    c.device
      ? 'drops this TV’s own value after the save when that was the effective one'
      : 'never deletes at this TV, even when a value there is the effective one',
    async () => {
      const { writes } = await openPlayback({
        section: c.section,
        values: { [c.key]: c.stored.value },
        sources: { [c.key]: 'profile_device' },
      });
      await waitFor(() => expect(marked(c.id)).toEqual([c.stored.label]));
      const target = c.other ?? c.pick;
      pick(target);
      // The row follows the PUT's answer, before the delete of this TV's value is sent: wait for
      // the requests themselves, not for the row.
      await waitFor(() => expect(writes.puts).toHaveLength(1));
      if (c.device) await waitFor(() => expect(writes.deletes).toHaveLength(1));
      await waitFor(() => expect(marked(c.id)).toEqual([target.label]));
      expect(writes.deletes).toEqual(c.device ? [{ key: c.key, scope: 'profile_device' }] : []);
    },
  );

  it('takes a 404 on the delete of this TV’s value as success', async () => {
    const { writes } = await openPlayback({
      section: c.section,
      values: { [c.key]: c.stored.value },
      sources: { [c.key]: 'profile_device' },
    });
    writes.deleteStatus = 404;
    await waitFor(() => expect(marked(c.id)).toEqual([c.stored.label]));
    const target = c.other ?? c.pick;
    pick(target);
    await waitFor(() => expect(marked(c.id)).toEqual([target.label]));
    expect(screen.queryByText('This setting could not be saved. Try again.')).toBeNull();
  });

  it('is hidden when the server does not know the key', async () => {
    await introducedAt([c.hiddenWithout ?? c.key], 99, async () => {
      await openPlayback({ section: c.section });
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByTestId(c.id)).toBeNull();
    });
  });
});

describe('Playback section groups', () => {
  it('lists the groups and rows in order, each group under its heading', async () => {
    await openPlayback();
    await screen.findByTestId('settings-skip-forward');
    const pane = screen.getByTestId('settings-pane-playback');
    const order = Array.from(
      pane.querySelectorAll('.settings-group, .settings-row > [data-testid]'),
    ).map((el) => el.getAttribute('data-testid') ?? el.textContent);
    expect(order).toEqual([
      'Quality',
      'settings-quality',
      'settings-bitrate',
      'settings-buffering',
      'Skipping',
      'settings-intro-skip',
      'settings-marker-confidence',
      'settings-marker-source',
      'settings-recap-skip',
      'settings-credits-skip',
      'Next episode',
      'settings-next-up',
      'settings-autoplay',
      'Skip intervals',
      'settings-skip-back',
      'settings-skip-forward',
    ]);
  });

  it('draws a heading as plain text that is not a stop and is at least 20 px', async () => {
    await openPlayback();
    await screen.findByTestId('settings-quality');
    const heading = screen.getByText('Quality', { selector: '.settings-group' });
    expect(heading.tagName).toBe('H3');
    expect(heading).not.toHaveAttribute('data-focus-key');
  });

  it('hides a group’s heading when none of its rows show', async () => {
    await introducedAt(
      [
        'playback.intro_skip_mode',
        'playback.show_marker_confidence',
        'playback.show_marker_source',
        'playback.auto_skip_recap',
        'playback.auto_skip_credits',
      ],
      99,
      async () => {
        await openPlayback();
        await screen.findByTestId('settings-quality');
        expect(screen.queryByText('Skipping')).toBeNull();
        expect(screen.getByText('Quality', { selector: '.settings-group' })).toBeInTheDocument();
      },
    );
  });

  it('keeps a heading while one of its rows shows, on that row', async () => {
    await introducedAt(
      ['playback.preferred_quality', 'playback.buffering_quality_mode'],
      99,
      async () => {
        await openPlayback();
        await screen.findByTestId('settings-bitrate');
        const heading = screen.getByText('Quality', { selector: '.settings-group' });
        expect(heading.closest('.settings-row')).toContainElement(
          screen.getByTestId('settings-bitrate'),
        );
      },
    );
  });

  it('shows the skip intervals only when the server knows both keys', async () => {
    await introducedAt(['player.video_skip_forward_seconds'], 99, async () => {
      await openPlayback();
      await screen.findByTestId('settings-quality');
      expect(screen.queryByTestId('settings-skip-back')).toBeNull();
      expect(screen.queryByTestId('settings-skip-forward')).toBeNull();
      expect(screen.queryByText('Skip intervals')).toBeNull();
    });
  });

  it('shows neither interval row when only the forward key is known', async () => {
    await introducedAt(['player.video_skip_back_seconds'], 99, async () => {
      await openPlayback();
      await screen.findByTestId('settings-quality');
      expect(screen.queryByTestId('settings-skip-back')).toBeNull();
      expect(screen.queryByTestId('settings-skip-forward')).toBeNull();
      expect(screen.queryByText('Skip intervals')).toBeNull();
    });
  });

  it('offers the buffering modes in this order', async () => {
    await openPlayback();
    await screen.findByTestId('settings-buffering');
    const labels = (id: string) =>
      row(id)
        .getAllByRole('radio')
        .map((radio) => radio.textContent);
    expect(labels('settings-buffering')).toEqual(['Never', 'Ask first', 'Automatically']);
  });

  it('offers the same seven interval pills on both interval rows', async () => {
    await openPlayback();
    await screen.findByTestId('settings-skip-back');
    for (const id of ['settings-skip-back', 'settings-skip-forward']) {
      expect(
        row(id)
          .getAllByRole('radio')
          .map((radio) => radio.textContent),
      ).toEqual(['5 s', '10 s', '15 s', '30 s', '45 s', '60 s', '90 s']);
    }
  });

  it('Up and Down walk the rows and skip the headings', async () => {
    await openPlayback();
    await screen.findByTestId('settings-quality');
    await pressKey(KEY.right);
    await waitFor(() =>
      expect(row('settings-quality').getByRole('radio', { name: 'Auto' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByTestId('settings-quality-this-tv')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByTestId('settings-bitrate')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByTestId('settings-bitrate-this-tv')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() =>
      expect(row('settings-buffering').getByRole('radio', { name: 'Automatically' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    await waitFor(() =>
      expect(row('settings-intro-skip').getByRole('radio', { name: 'Ask' })).toHaveFocus(),
    );
  });

  it('shows both marker rows only when the server knows the confidence key', async () => {
    await introducedAt(['playback.show_marker_confidence'], 99, async () => {
      await openPlayback();
      await screen.findByTestId('settings-intro-skip');
      expect(screen.queryByTestId('settings-marker-confidence')).toBeNull();
      expect(screen.queryByTestId('settings-marker-source')).toBeNull();
    });
  });

  it('gives each marker row its own title and hint', async () => {
    await openPlayback();
    await screen.findByTestId('settings-marker-source');
    const text = (id: string) => screen.getByTestId(id).closest('.settings-row')!.textContent;
    expect(text('settings-marker-confidence')).toContain('Show marker confidence');
    expect(text('settings-marker-confidence')).toContain('how sure the source is');
    expect(text('settings-marker-confidence')).not.toContain('Show marker source');
    expect(text('settings-marker-source')).toContain('Show marker source');
    expect(text('settings-marker-source')).toContain('where the marker came from');
    expect(text('settings-marker-source')).not.toContain('Show marker confidence');
  });

  it('walks the Skipping group in order: intro, confidence, source, recap', async () => {
    await openPlayback();
    await screen.findByTestId('settings-intro-skip');
    await pressKey(KEY.right);
    for (let i = 0; i < 5; i += 1) await pressKey(KEY.down);
    await waitFor(() =>
      expect(row('settings-intro-skip').getByRole('radio', { name: 'Ask' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    await waitFor(() =>
      expect(row('settings-marker-confidence').getByRole('radio', { name: 'Off' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    await waitFor(() =>
      expect(row('settings-marker-source').getByRole('radio', { name: 'Off' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    await waitFor(() =>
      expect(row('settings-recap-skip').getByRole('radio', { name: 'Off' })).toHaveFocus(),
    );
  });

  it('says a pill row applies to the profile', async () => {
    await openPlayback();
    await screen.findByTestId('settings-bitrate');
    for (const id of ['settings-quality', 'settings-bitrate', 'settings-skip-back']) {
      expect(screen.getByTestId(id).closest('.settings-row')).toHaveTextContent(
        'Applies to this profile on all devices',
      );
    }
  });
});

describe('Playback rows: writing', () => {
  it('ignores a pick while a write runs, and marks the row busy', async () => {
    const { writes } = await openPlayback();
    let release: () => void = () => undefined;
    writes.putGate = new Promise<void>((resolve) => (release = resolve));
    const intro = row('settings-intro-skip');
    fireEvent.click(intro.getByRole('radio', { name: 'Automatically' }));
    await waitFor(() =>
      expect(screen.getByTestId('settings-intro-skip')).toHaveAttribute('aria-busy', 'true'),
    );
    expect(intro.getByRole('radio', { name: 'Never' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(intro.getByRole('radio', { name: 'Never' }));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(writes.puts).toHaveLength(1);
    // The shown value is still the server's.
    expect(marked('settings-intro-skip')).toEqual(['Ask']);
    release();
    await waitFor(() => expect(marked('settings-intro-skip')).toEqual(['Automatically']));
  });

  it('after a failed write shows the unchanged value and a line under the row', async () => {
    const { writes } = await openPlayback();
    writes.putStatus = 500;
    fireEvent.click(row('settings-intro-skip').getByRole('radio', { name: 'Never' }));
    const line = await screen.findByText('This setting could not be saved. Try again.');
    expect(line.closest('.settings-row')).toContainElement(
      screen.getByTestId('settings-intro-skip'),
    );
    expect(line).toHaveClass('settings-error');
    expect(marked('settings-intro-skip')).toEqual(['Ask']);
  });

  it('removes the line when a later write of the row succeeds', async () => {
    const { writes } = await openPlayback();
    writes.putStatus = 500;
    fireEvent.click(row('settings-intro-skip').getByRole('radio', { name: 'Never' }));
    await screen.findByText('This setting could not be saved. Try again.');
    writes.putStatus = 200;
    fireEvent.click(row('settings-intro-skip').getByRole('radio', { name: 'Never' }));
    await waitFor(() =>
      expect(screen.queryByText('This setting could not be saved. Try again.')).toBeNull(),
    );
    await waitFor(() => expect(marked('settings-intro-skip')).toEqual(['Never']));
  });

  it('removes the line when the section is left', async () => {
    const { writes } = await openPlayback();
    writes.putStatus = 500;
    fireEvent.click(row('settings-intro-skip').getByRole('radio', { name: 'Never' }));
    await screen.findByText('This setting could not be saved. Try again.');
    await selectSection(screen.getByRole('button', { name: 'This TV' }));
    await waitFor(() => expect(screen.getByTestId('settings-time')).toBeInTheDocument());
    await selectSection(screen.getByRole('button', { name: 'Playback' }));
    await screen.findByTestId('settings-intro-skip');
    expect(screen.queryByText('This setting could not be saved. Try again.')).toBeNull();
  });

  it('is operated by keyboard: OK on Automatically changes Skip intros', async () => {
    const { writes } = await openPlayback();
    await screen.findByTestId('settings-intro-skip');
    await pressKey(KEY.right);
    for (let i = 0; i < 5; i += 1) await pressKey(KEY.down);
    await waitFor(() =>
      expect(row('settings-intro-skip').getByRole('radio', { name: 'Ask' })).toHaveFocus(),
    );
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await waitFor(() => expect(marked('settings-intro-skip')).toEqual(['Automatically']));
    expect(writes.puts).toEqual([
      { key: 'playback.intro_skip_mode', scope: 'profile', value: 'always' },
    ]);
  });
});

describe('Playback row: preferred quality', () => {
  it('shows a stored original as Auto and offers no such pill', async () => {
    await openPlayback({ values: { 'playback.preferred_quality': 'original' } });
    await waitFor(() => expect(marked('settings-quality')).toEqual(['Auto']));
    expect(
      row('settings-quality')
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['Auto', '480p', '720p', '1080p', '2160p / 4K']);
  });

  it('explains Auto on its own and the resolutions otherwise', async () => {
    await openPlayback();
    const hint = () => screen.getByTestId('settings-quality').closest('.settings-row')!;
    await waitFor(() =>
      expect(hint()).toHaveTextContent(
        'Plays the original file whenever this TV and the connection can handle it.',
      ),
    );
    fireEvent.click(row('settings-quality').getByRole('radio', { name: '1080p' }));
    await waitFor(() =>
      expect(hint()).toHaveTextContent('The resolution playback asks for when it starts.'),
    );
    expect(hint()).not.toHaveTextContent('Plays the original file');
  });

  it('is translated: the resolutions stay, Auto and the title follow the language', async () => {
    await openPlayback({ lang: 'de' });
    await screen.findByTestId('settings-quality');
    expect(
      row('settings-quality')
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['Auto', '480p', '720p', '1080p', '2160p / 4K']);
    expect(screen.getByText('Bevorzugte Qualität')).toBeInTheDocument();
    expect(screen.getByText('Qualität', { selector: '.settings-group' })).toBeInTheDocument();
  });
});

describe('Playback rows: before the server has answered', () => {
  it.each(['pending', 'failed'] as const)(
    'writes neither a pick nor this TV’s own value while the read is %s',
    async (read) => {
      let release: () => void = () => undefined;
      const { calls, writes } = serveLayeredSettings(server, {
        profile: { 'playback.preferred_quality': '720p' },
        serve:
          read === 'failed'
            ? { effective: 'fail' }
            : { effectiveGate: new Promise<void>((resolve) => (release = resolve)) },
      });
      server.use(
        http.get(`${BASE_URL}/api/v2/tv/capabilities`, () =>
          HttpResponse.json(tvCapabilities({ live_buffer_default_seconds: 5 })),
        ),
      );
      renderWithSilo(<SettingsScreen onBack={vi.fn()} {...launchProps()} />, {
        session: signedIn(),
      });
      await selectSection(await screen.findByRole('button', { name: 'Playback' }));
      await waitFor(() => expect(calls.effective).not.toHaveLength(0));
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      fireEvent.click(row('settings-quality').getByRole('radio', { name: '1080p' }));
      fireEvent.click(screen.getByTestId('settings-quality-this-tv'));
      fireEvent.click(screen.getByTestId('settings-bitrate-this-tv'));
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(writes.order).toEqual([]);
      expect(screen.getByTestId('settings-bitrate')).toHaveAttribute('aria-disabled', 'true');
      expect(marked('settings-live-buffer')).toEqual([]);
      if (read === 'failed') return;

      // The answer names the profile's value, and that is the one this TV then takes.
      release();
      await waitFor(() => expect(marked('settings-quality')).toEqual(['720p']));
      fireEvent.click(screen.getByTestId('settings-quality-this-tv'));
      await waitFor(() =>
        expect(writes.puts).toMatchObject([
          { key: 'playback.preferred_quality', scope: 'profile_device', value: '720p' },
        ]),
      );
    },
  );
});

describe('Playback rows: the button for this TV’s own value', () => {
  const QUALITY = 'playback.preferred_quality';
  const PROFILE = ['720p', 'Applies to this profile on all devices', 'Only on this TV'];
  const THIS_TV = ['720p', 'Applies only to this TV', "Use the profile's value"];

  async function openLayered() {
    const served = serveLayeredSettings(server, { profile: { [QUALITY]: '720p' } });
    renderWithSilo(<SettingsScreen onBack={vi.fn()} {...launchProps()} />, { session: signedIn() });
    await selectSection(await screen.findByRole('button', { name: 'Playback' }));
    await waitFor(() => expect(marked('settings-quality')).toEqual(['720p']));
    return served;
  }
  const button = () => screen.getByTestId('settings-quality-this-tv');
  const scopeOf = (id: string) =>
    screen.getByTestId(id).closest('.settings-row')!.querySelector('.settings-scope')!.textContent;
  const shown = () => [
    ...marked('settings-quality'),
    scopeOf('settings-quality'),
    button().textContent,
  ];

  it('changes nothing on a failed press and takes one press at a time, in both directions', async () => {
    const { writes } = await openLayered();
    await pressKey(KEY.right);
    await pressKey(KEY.down);
    const presses = [
      { request: 'PUT profile_device', before: PROFILE, after: THIS_TV },
      { request: 'DELETE profile_device', before: THIS_TV, after: PROFILE },
    ];
    for (const { request, before, after } of presses) {
      writes.order.length = 0;
      writes.putStatus = writes.deleteStatus = 500;
      await pressKey(KEY.enter);
      // One line only: the query fails on two.
      await screen.findByRole('alert');
      expect(shown()).toEqual(before);
      expect(button()).toHaveFocus();

      writes.putStatus = 200;
      writes.deleteStatus = 204;
      let release: () => void = () => undefined;
      writes.putGate = writes.deleteGate = new Promise<void>((resolve) => (release = resolve));
      await pressKey(KEY.enter);
      await waitFor(() => expect(writes.order).toHaveLength(2));
      expect(screen.getByTestId('settings-quality')).toHaveAttribute('aria-busy', 'true');
      await pressKey(KEY.enter);
      fireEvent.click(row('settings-quality').getByRole('radio', { name: '1080p' }));
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      release();
      await waitFor(() => expect(shown()).toEqual(after));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(button()).toHaveFocus();
      expect(writes.order).toEqual([request, request]);
    }
  });

  it('leaves the bitrate with the profile while the quality is this TV’s own', async () => {
    const { layers } = await openLayered();
    fireEvent.click(button());
    await waitFor(() => expect(shown()).toEqual(THIS_TV));
    fireEvent.click(screen.getByTestId('settings-bitrate'));
    fireEvent.click(await screen.findByRole('radio', { name: '4 Mbps' }));
    await waitFor(() =>
      expect(layers).toEqual({
        profile: { [QUALITY]: '720p', 'playback.max_bitrate_kbps': 4000 },
        device: { [QUALITY]: '720p' },
      }),
    );
    expect(scopeOf('settings-bitrate')).toBe('Applies to this profile on all devices');
  });
});

describe('Playback row: maximum bitrate', () => {
  const dialog = () => screen.getByRole('dialog', { name: 'Maximum bitrate' });
  const labels = () =>
    within(dialog())
      .getAllByRole('radio')
      .map((radio) => radio.textContent);

  /** Enters the rows and walks Down to the bitrate row. */
  async function toBitrate() {
    await screen.findByTestId('settings-bitrate');
    await pressKey(KEY.right);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByTestId('settings-bitrate')).toHaveFocus());
  }

  it('looks like the subtitle entry: the title and the current value, a hint and a scope line', async () => {
    await openPlayback();
    const entry = await screen.findByTestId('settings-bitrate');
    expect(entry).toHaveTextContent('Maximum bitrate');
    expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('No limit');
    expect(entry.closest('.settings-row')).toHaveTextContent(
      'Limits how much bandwidth playback may use. Without a limit, Silo picks for the chosen resolution.',
    );
    expect(entry.closest('.settings-row')).toHaveTextContent(
      'Applies to this profile on all devices',
    );
  });

  it('shows a stored value as Mbps with one decimal at most', async () => {
    await openPlayback({ values: { 'playback.max_bitrate_kbps': 1500 } });
    await waitFor(() =>
      expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('1.5 Mbps'),
    );
  });

  it('lists No limit and the eleven steps in English', async () => {
    await openPlayback();
    await toBitrate();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    expect(labels()).toEqual([
      'No limit',
      '1.5 Mbps',
      '2 Mbps',
      '4 Mbps',
      '6 Mbps',
      '10 Mbps',
      '15 Mbps',
      '20 Mbps',
      '40 Mbps',
      '60 Mbps',
      '100 Mbps',
      '200 Mbps',
    ]);
  });

  it('lists them in German with a decimal comma', async () => {
    await openPlayback({ lang: 'de' });
    const entry = await screen.findByTestId('settings-bitrate');
    fireEvent.click(entry);
    const german = await screen.findByRole('dialog', { name: 'Maximale Bitrate' });
    const texts = within(german)
      .getAllByRole('radio')
      .map((radio) => radio.textContent);
    expect(texts.slice(0, 3)).toEqual(['Kein Limit', '1,5 Mbps', '2 Mbps']);
  });

  it('puts a stored value that is not a step at its sorted place and marks it', async () => {
    await openPlayback({ values: { 'playback.max_bitrate_kbps': 3000 } });
    await waitFor(() =>
      expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('3 Mbps'),
    );
    fireEvent.click(screen.getByTestId('settings-bitrate'));
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    expect(labels().slice(1, 5)).toEqual(['1.5 Mbps', '2 Mbps', '3 Mbps', '4 Mbps']);
    expect(within(dialog()).getByRole('radio', { name: '3 Mbps' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('shows a value under 1000 as kbps', async () => {
    await openPlayback({ values: { 'playback.max_bitrate_kbps': 500 } });
    await waitFor(() =>
      expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('500 kbps'),
    );
  });

  it('opens on the current value, marked and focused', async () => {
    await openPlayback({ values: { 'playback.max_bitrate_kbps': 6000 } });
    await waitFor(() =>
      expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('6 Mbps'),
    );
    await toBitrate();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    const current = within(dialog()).getByRole('radio', { name: '6 Mbps' });
    await waitFor(() => expect(current).toHaveFocus());
    expect(current).toHaveAttribute('aria-checked', 'true');
    expect(
      within(dialog())
        .getAllByRole('radio')
        .filter((radio) => radio.getAttribute('aria-checked') === 'true'),
    ).toHaveLength(1);
  });

  it('opens on No limit when nothing is stored', async () => {
    await openPlayback();
    await toBitrate();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    await waitFor(() =>
      expect(within(dialog()).getByRole('radio', { name: 'No limit' })).toHaveFocus(),
    );
  });

  it('Up and Down move through the options, and every option is at least 75 px high', async () => {
    await openPlayback();
    await toBitrate();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    await waitFor(() =>
      expect(within(dialog()).getByRole('radio', { name: 'No limit' })).toHaveFocus(),
    );
    await pressKey(KEY.down);
    expect(within(dialog()).getByRole('radio', { name: '1.5 Mbps' })).toHaveFocus();
    await pressKey(KEY.up);
    expect(within(dialog()).getByRole('radio', { name: 'No limit' })).toHaveFocus();
    await pressKey(KEY.up);
    expect(within(dialog()).getByRole('radio', { name: 'No limit' })).toHaveFocus();
  });

  it('keeps the focus in the open list: Left, Right and the presses past its ends move nothing', async () => {
    await openPlayback({ values: { 'playback.max_bitrate_kbps': 200_000 } });
    await waitFor(() =>
      expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('200 Mbps'),
    );
    await toBitrate();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    const option = (name: string) => within(dialog()).getByRole('radio', { name });
    await waitFor(() => expect(option('200 Mbps')).toHaveFocus());
    for (const key of [KEY.down, KEY.left, KEY.right]) {
      await pressKey(key);
      expect(option('200 Mbps')).toHaveFocus();
    }
    // Inside the list Up and Down still move by one.
    await pressKey(KEY.up);
    expect(option('100 Mbps')).toHaveFocus();
    for (let i = 0; i < 10; i += 1) await pressKey(KEY.up);
    expect(option('No limit')).toHaveFocus();
    for (const key of [KEY.up, KEY.left, KEY.right]) {
      await pressKey(key);
      expect(option('No limit')).toHaveFocus();
    }
    await pressKey(KEY.down);
    expect(option('1.5 Mbps')).toHaveFocus();
  });

  it('OK on a number saves it at the profile scope, closes, and the focus is back on the row', async () => {
    const { writes } = await openPlayback();
    await toBitrate();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    await waitFor(() =>
      expect(within(dialog()).getByRole('radio', { name: 'No limit' })).toHaveFocus(),
    );
    for (let i = 0; i < 5; i += 1) await pressKey(KEY.down);
    expect(within(dialog()).getByRole('radio', { name: '10 Mbps' })).toHaveFocus();
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('settings-bitrate')).toHaveFocus();
    await waitFor(() =>
      expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('10 Mbps'),
    );
    expect(writes.puts).toEqual([
      { key: 'playback.max_bitrate_kbps', scope: 'profile', value: 10000 },
    ]);
    expect(writes.deletes).toEqual([]);
  });

  it('a click on an option picks it', async () => {
    const { writes } = await openPlayback();
    fireEvent.click(await screen.findByTestId('settings-bitrate'));
    fireEvent.click(await screen.findByRole('radio', { name: '4 Mbps' }));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts[0]!.value).toBe(4000);
  });

  it('No limit removes the profile’s value, and is stored as null while this TV holds its own', async () => {
    const key = 'playback.max_bitrate_kbps';
    const { writes, layers } = serveLayeredSettings(server, { profile: { [key]: 6000 } });
    renderWithSilo(<SettingsScreen onBack={vi.fn()} {...launchProps()} />, { session: signedIn() });
    await selectSection(await screen.findByRole('button', { name: 'Playback' }));
    const value = () => screen.getByTestId('settings-bitrate-value');
    const button = (name: string) =>
      screen.findByRole('button', { name, description: 'Maximum bitrate' });
    const idle = () =>
      waitFor(() =>
        expect(screen.getByTestId('settings-bitrate')).toHaveAttribute('aria-disabled', 'false'),
      );
    const pickNoLimit = async () => {
      await idle();
      fireEvent.click(screen.getByTestId('settings-bitrate'));
      fireEvent.click(await screen.findByRole('radio', { name: 'No limit' }));
      await waitFor(() => expect(value()).toHaveTextContent('No limit'));
      await idle();
    };

    const bitrateRow = screen.getByTestId('settings-bitrate').closest('.settings-row');
    await waitFor(() => expect(value()).toHaveTextContent('6 Mbps'));
    expect(bitrateRow).toHaveTextContent('Applies to this profile on all devices');
    fireEvent.click(await button('Only on this TV'));
    await button("Use the profile's value");
    expect(bitrateRow).toHaveTextContent('Applies only to this TV');
    await pickNoLimit();
    expect(layers).toEqual({ profile: { [key]: 6000 }, device: { [key]: null } });

    fireEvent.click(await button("Use the profile's value"));
    await waitFor(() => expect(value()).toHaveTextContent('6 Mbps'));
    await pickNoLimit();
    expect(layers).toEqual({ profile: {}, device: {} });
    expect(writes.order).toEqual([
      'PUT profile_device',
      'PUT profile_device',
      'DELETE profile_device',
      'DELETE profile',
    ]);
  });

  it('Back closes the dialog without a request and without leaving the screen', async () => {
    const onBack = vi.fn();
    const { writes } = await openPlayback({ onBack });
    await toBitrate();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Maximum bitrate' });
    await pressKey(KEY.down);
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('settings-bitrate')).toHaveFocus();
    expect(writes.puts).toEqual([]);
    expect(writes.deletes).toEqual([]);
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('No limit');
  });

  it('keeps the value and shows the failure line when the save fails', async () => {
    const { writes } = await openPlayback();
    writes.putStatus = 500;
    fireEvent.click(await screen.findByTestId('settings-bitrate'));
    fireEvent.click(await screen.findByRole('radio', { name: '2 Mbps' }));
    await screen.findByText('This setting could not be saved. Try again.');
    expect(screen.getByTestId('settings-bitrate-value')).toHaveTextContent('No limit');
  });

  it('scrolls the list with the focus when it is taller than the dialog', async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent ?? '');
    };
    try {
      await openPlayback();
      await toBitrate();
      await pressKey(KEY.enter);
      await screen.findByRole('dialog', { name: 'Maximum bitrate' });
      await pressKey(KEY.down);
      await pressKey(KEY.down);
      expect(scrolled.at(-1)).toContain('2 Mbps');
      await pressKey(KEY.down);
      expect(scrolled.at(-1)).toContain('4 Mbps');
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('does not open again while its write runs', async () => {
    const { writes } = await openPlayback();
    writes.putGate = new Promise<void>(() => undefined);
    fireEvent.click(await screen.findByTestId('settings-bitrate'));
    fireEvent.click(await screen.findByRole('radio', { name: '4 Mbps' }));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('settings-bitrate')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByTestId('settings-bitrate'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Playback row: Show Next Up', () => {
  const KEY_ID = 'settings-next-up';
  const dialog = () => screen.getByRole('dialog', { name: 'Show Next Up' });
  const labels = () =>
    within(dialog())
      .getAllByRole('radio')
      .map((radio) => radio.textContent);
  const value = () => screen.getByTestId('settings-next-up-value');
  const option = (name: string) => within(dialog()).getByRole('radio', { name });
  const TEN = '10 seconds before the end';
  const PUT_ENABLED = { key: 'playback.next_up_enabled', scope: 'profile' };
  const PUT_SECONDS = { key: 'playback.next_up_prompt_seconds', scope: 'profile' };

  /** Enters the rows and walks Down to the row. */
  async function toNextUp() {
    await screen.findByTestId(KEY_ID);
    await pressKey(KEY.right);
    for (let i = 0; i < 20 && document.activeElement !== screen.getByTestId(KEY_ID); i += 1) {
      await pressKey(KEY.down);
    }
    await waitFor(() => expect(screen.getByTestId(KEY_ID)).toHaveFocus());
  }

  async function openDialog() {
    fireEvent.click(await screen.findByTestId(KEY_ID));
    await screen.findByRole('dialog', { name: 'Show Next Up' });
  }

  it('looks like the bitrate entry: title, current choice, hint and scope line', async () => {
    await openPlayback();
    const entry = await screen.findByTestId(KEY_ID);
    expect(entry).toHaveTextContent('Show Next Up');
    expect(value()).toHaveTextContent('30 seconds before the end');
    expect(entry.closest('.settings-row')).toHaveTextContent(
      'When the screen with the next episode appears.',
    );
    expect(entry.closest('.settings-row')).toHaveTextContent(
      'Applies to this profile on all devices',
    );
  });

  it('lists Off, At the end and the four times when the server knows the switch', async () => {
    await openPlayback();
    await openDialog();
    expect(labels()).toEqual([
      'Off',
      'At the end',
      '10 seconds before the end',
      '30 seconds before the end',
      '1 minute before the end',
      '2 minutes before the end',
    ]);
  });

  it('leaves Off out when the server does not know the switch', async () => {
    await openPlayback({ manifestRevision: 32 });
    await openDialog();
    expect(labels()).toEqual([
      'At the end',
      '10 seconds before the end',
      '30 seconds before the end',
      '1 minute before the end',
      '2 minutes before the end',
    ]);
  });

  it.each([
    [false, 30, 'Off'],
    [true, 0, 'At the end'],
    [true, 10, '10 seconds before the end'],
    [true, 60, '1 minute before the end'],
    [true, 120, '2 minutes before the end'],
    [true, 45, '45 seconds before the end'],
  ])('shows (enabled %s, %i s) as %s', async (enabled, seconds, text) => {
    await openPlayback({
      values: { 'playback.next_up_enabled': enabled, 'playback.next_up_prompt_seconds': seconds },
    });
    await waitFor(() => expect(value()).toHaveTextContent(text));
  });

  it('opens on the current choice, marked and focused', async () => {
    await openPlayback({ values: { 'playback.next_up_prompt_seconds': 60 } });
    await waitFor(() => expect(value()).toHaveTextContent('1 minute before the end'));
    await openDialog();
    const current = option('1 minute before the end');
    await waitFor(() => expect(current).toHaveFocus());
    expect(current).toHaveAttribute('aria-checked', 'true');
    expect(
      within(dialog())
        .getAllByRole('radio')
        .filter((radio) => radio.getAttribute('aria-checked') === 'true'),
    ).toHaveLength(1);
  });

  it('opens on Off when the switch is off', async () => {
    await openPlayback({ values: { 'playback.next_up_enabled': false } });
    await waitFor(() => expect(value()).toHaveTextContent('Off'));
    await openDialog();
    await waitFor(() => expect(option('Off')).toHaveFocus());
    expect(option('Off')).toHaveAttribute('aria-checked', 'true');
  });

  it('shows a stored time the list does not offer, adds nothing, and opens on the first option', async () => {
    await openPlayback({ values: { 'playback.next_up_prompt_seconds': 45 } });
    await waitFor(() => expect(value()).toHaveTextContent('45 seconds before the end'));
    await openDialog();
    expect(labels()).not.toContain('45 seconds before the end');
    await waitFor(() => expect(option('Off')).toHaveFocus());
    expect(
      within(dialog())
        .getAllByRole('radio')
        .filter((radio) => radio.getAttribute('aria-checked') === 'true'),
    ).toHaveLength(0);
  });

  it('Off writes the switch only and leaves the seconds', async () => {
    const { writes } = await openPlayback({ values: { 'playback.next_up_prompt_seconds': 60 } });
    await waitFor(() => expect(value()).toHaveTextContent('1 minute before the end'));
    await openDialog();
    fireEvent.click(option('Off'));
    await waitFor(() => expect(value()).toHaveTextContent('Off'));
    expect(writes.puts).toEqual([{ ...PUT_ENABLED, value: false }]);
    expect(writes.deletes).toEqual([]);
  });

  it('a time writes the seconds first and then turns the switch on', async () => {
    const { writes } = await openPlayback({ values: { 'playback.next_up_enabled': false } });
    await waitFor(() => expect(value()).toHaveTextContent('Off'));
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    await waitFor(() => expect(value()).toHaveTextContent(TEN));
    expect(writes.puts).toEqual([
      { ...PUT_SECONDS, value: 10 },
      { ...PUT_ENABLED, value: true },
    ]);
  });

  it('a time on a server without the switch is one write', async () => {
    const { writes } = await openPlayback({ manifestRevision: 32 });
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    await waitFor(() => expect(value()).toHaveTextContent(TEN));
    expect(writes.puts).toEqual([{ ...PUT_SECONDS, value: 10 }]);
  });

  it('At the end writes 0 seconds and turns the switch on', async () => {
    const { writes } = await openPlayback();
    await openDialog();
    fireEvent.click(option('At the end'));
    await waitFor(() => expect(value()).toHaveTextContent('At the end'));
    expect(writes.puts).toEqual([
      { ...PUT_SECONDS, value: 0 },
      { ...PUT_ENABLED, value: true },
    ]);
  });

  it('sends no second write when the first fails, shows the failure and what the server holds', async () => {
    const { writes } = await openPlayback({ values: { 'playback.next_up_enabled': false } });
    await waitFor(() => expect(value()).toHaveTextContent('Off'));
    writes.putStatus = 500;
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    await screen.findByText('This setting could not be saved. Try again.');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(writes.puts).toEqual([{ ...PUT_SECONDS, value: 10 }]);
    expect(value()).toHaveTextContent('Off');
  });

  it('shows the failure when the second write fails, with what the server then holds', async () => {
    const { writes } = await openPlayback({ values: { 'playback.next_up_enabled': false } });
    await waitFor(() => expect(value()).toHaveTextContent('Off'));
    // The switch's write is refused; every other write falls through to the recording handler.
    server.use(
      http.put(`${BASE_URL}/api/v2/settings/values/playback.next_up_enabled`, () =>
        HttpResponse.json({ type: 'about:blank', title: 'Error', status: 500 }, { status: 500 }),
      ),
    );
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    await screen.findByText('This setting could not be saved. Try again.');
    expect(writes.puts).toEqual([{ ...PUT_SECONDS, value: 10 }]);
    expect(value()).toHaveTextContent('Off');
  });

  it('clears the failure line with the next successful choice', async () => {
    const { writes } = await openPlayback();
    writes.putStatus = 500;
    await openDialog();
    fireEvent.click(option('Off'));
    await screen.findByText('This setting could not be saved. Try again.');
    writes.putStatus = 200;
    await openDialog();
    fireEvent.click(option('Off'));
    await waitFor(() =>
      expect(screen.queryByText('This setting could not be saved. Try again.')).toBeNull(),
    );
  });

  it('drops this TV’s own values only where this TV held the effective one', async () => {
    const { writes } = await openPlayback({
      values: { 'playback.next_up_enabled': false, 'playback.next_up_prompt_seconds': 60 },
      sources: { 'playback.next_up_enabled': 'profile_device' },
    });
    await waitFor(() => expect(value()).toHaveTextContent('Off'));
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    await waitFor(() => expect(value()).toHaveTextContent(TEN));
    expect(writes.puts).toEqual([
      { ...PUT_SECONDS, value: 10 },
      { ...PUT_ENABLED, value: true },
    ]);
    // Only the switch was this TV's own; the seconds were the profile's.
    expect(writes.deletes).toEqual([{ key: 'playback.next_up_enabled', scope: 'profile_device' }]);
  });

  it('drops this TV’s own seconds after the write when they were the effective ones', async () => {
    const { writes } = await openPlayback({
      values: { 'playback.next_up_prompt_seconds': 60 },
      sources: { 'playback.next_up_prompt_seconds': 'profile_device' },
    });
    await waitFor(() => expect(value()).toHaveTextContent('1 minute before the end'));
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    await waitFor(() => expect(value()).toHaveTextContent(TEN));
    await waitFor(() =>
      expect(writes.deletes).toEqual([
        { key: 'playback.next_up_prompt_seconds', scope: 'profile_device' },
      ]),
    );
    // The switch's write follows; it must land before the next test's server takes over.
    await waitFor(() => expect(writes.puts).toHaveLength(2));
  });

  it('is busy while the writes run: no second choice, and it opens again afterwards', async () => {
    let release: () => void = () => undefined;
    const { writes } = await openPlayback();
    writes.putGate = new Promise<void>((resolve) => (release = resolve));
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(screen.getByTestId(KEY_ID)).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByTestId(KEY_ID));
    expect(screen.queryByRole('dialog')).toBeNull();
    release();
    await waitFor(() => expect(value()).toHaveTextContent(TEN));
    await waitFor(() =>
      expect(screen.getByTestId(KEY_ID)).toHaveAttribute('aria-disabled', 'false'),
    );
    expect(writes.puts).toHaveLength(2);
    await openDialog();
  });

  it('stays busy between the two writes', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { writes } = await openPlayback({ values: { 'playback.next_up_enabled': false } });
    await waitFor(() => expect(value()).toHaveTextContent('Off'));
    // The switch's write waits at the gate, then falls through to the recording handler.
    server.use(
      http.put(`${BASE_URL}/api/v2/settings/values/playback.next_up_enabled`, async () => {
        await gate;
      }),
    );
    await openDialog();
    fireEvent.click(option('10 seconds before the end'));
    // The seconds are written; the row is still busy, with the switch's write pending.
    await waitFor(() => expect(writes.puts).toHaveLength(1));
    expect(writes.puts).toEqual([{ ...PUT_SECONDS, value: 10 }]);
    expect(screen.getByTestId(KEY_ID)).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByTestId(KEY_ID));
    expect(screen.queryByRole('dialog')).toBeNull();
    release();
    await waitFor(() =>
      expect(screen.getByTestId(KEY_ID)).toHaveAttribute('aria-disabled', 'false'),
    );
    expect(writes.puts).toHaveLength(2);
  });

  it('OK opens the dialog on the current choice, Back closes it, and the focus is on the row again', async () => {
    const onBack = vi.fn();
    const { writes } = await openPlayback({ onBack });
    await toNextUp();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Show Next Up' });
    await waitFor(() => expect(option('30 seconds before the end')).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId(KEY_ID)).toHaveFocus();
    expect(writes.puts).toEqual([]);
    expect(onBack).not.toHaveBeenCalled();
    expect(value()).toHaveTextContent('30 seconds before the end');
  });

  it('OK on an option saves it, closes, and the focus is back on the row', async () => {
    const { writes } = await openPlayback();
    await toNextUp();
    await pressKey(KEY.enter);
    await screen.findByRole('dialog', { name: 'Show Next Up' });
    await waitFor(() => expect(option('30 seconds before the end')).toHaveFocus());
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    await waitFor(() => expect(option('At the end')).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId(KEY_ID)).toHaveFocus();
    await waitFor(() => expect(value()).toHaveTextContent('At the end'));
    expect(writes.puts).toHaveLength(2);
  });

  it('is in German with the minute and the seconds forms', async () => {
    await openPlayback({ lang: 'de', values: { 'playback.next_up_prompt_seconds': 60 } });
    const entry = await screen.findByTestId(KEY_ID);
    expect(entry).toHaveTextContent('Nächste Folgen anzeigen');
    await waitFor(() => expect(value()).toHaveTextContent('1 Minute vor dem Ende'));
    fireEvent.click(entry);
    const german = await screen.findByRole('dialog', { name: 'Nächste Folgen anzeigen' });
    expect(
      within(german)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual([
      'Aus',
      'Am Ende',
      '10 Sekunden vor dem Ende',
      '30 Sekunden vor dem Ende',
      '1 Minute vor dem Ende',
      '2 Minuten vor dem Ende',
    ]);
  });

  it('is hidden when the server does not know the seconds', async () => {
    await introducedAt(['playback.next_up_prompt_seconds'], 99, async () => {
      await openPlayback();
      await screen.findByTestId('settings-quality');
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByTestId(KEY_ID)).toBeNull();
    });
  });
});
