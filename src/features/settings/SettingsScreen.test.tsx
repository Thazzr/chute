import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getResumeRewind, setResumeRewind } from '../../playback/resumeRewind';
import {
  getStillWatchingThreshold,
  setStillWatchingThreshold,
} from '../../playback/upnext/stillWatching';
import { getTimeMode, setTimeMode } from '../../playback/timeDisplay';
import { Session } from '../../api/session';
import { getCurrentFocusKey } from '../../app/nav';
import { BASE_URL, account } from '../../test/apiFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { selectSection } from '../../test/selectSection';
import { serveSettings } from '../../test/settingsFixtures';
import { applyLessMotion } from './lessMotion';
import { PROFILE_SETTINGS, useProfileSettings, useServerKnowsSetting } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';
import { launchProps } from '../../test/launchFixtures';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

beforeEach(() => {
  window.localStorage.clear();
});

function signedInSession(): Session {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return session;
}

/** Every key a row of the Playback section edits. */
const PLAYBACK_KEYS = [
  'playback.preferred_quality',
  'playback.max_bitrate_kbps',
  'playback.buffering_quality_mode',
  'playback.intro_skip_mode',
  'playback.auto_skip_recap',
  'playback.auto_skip_credits',
  'playback.auto_play_next',
  'playback.next_up_prompt_seconds',
  'player.video_skip_back_seconds',
  'player.video_skip_forward_seconds',
] as const;

/** Every key a row of the Appearance section edits. */
const APPEARANCE_KEYS = [
  'ui.title_art',
  'ui.theme_music_enabled',
  'ui.theme_music_loop',
  'catalog.hide_unwatched_episode_images',
  'catalog.hide_unwatched_episode_overviews',
  'ui.card_overlays_enabled',
  'ui.date_format',
  'ui.time_format',
  'ui.text_scale',
  'ui.text_weight',
  'ui.high_contrast',
] as const;

/** Every key a row of the Home & Libraries section edits. */
const HOME_KEYS = [
  'ui.next_up_mode',
  'ui.next_up_new_releases_first',
  'home.hide_watched_items',
  'ui.disabled_library_ids',
] as const;

/** The manifest revision `setup` moves the Playback keys to, out of its server's reach. */
const SHIFTED_AT = 30;

/**
 * Opens the screen for a signed-in profile on a server that knows the app language but none of
 * the Playback section's keys, so Language & Subtitles is the first section, and This TV and About Chute follow.
 * Resolves once the first row of the language section is on the screen.
 */
async function setup({
  values = {},
  lang,
}: { values?: Record<string, unknown>; lang?: 'de' } = {}) {
  const onBack = vi.fn();
  const defs = [
    ...PLAYBACK_KEYS,
    ...APPEARANCE_KEYS,
    ...HOME_KEYS,
    'playback.show_marker_confidence',
  ].map(
    (key) => PROFILE_SETTINGS[key as keyof typeof PROFILE_SETTINGS] as { introducedIn: number },
  );
  const before = defs.map((def) => def.introducedIn);
  for (const def of defs) def.introducedIn = SHIFTED_AT;
  restoreRegistry = () => defs.forEach((def, index) => (def.introducedIn = before[index]!));
  serveSettings(server, { manifestRevision: 28, values });
  const view = renderWithSilo(<AfterSettings onBack={onBack} />, {
    lang,
    session: signedInSession(),
  });
  await screen.findByTestId('settings-language');
  return { onBack, ...view };
}
let restoreRegistry = () => {};

/** The screen mounts once the profile's settings are read, as when it opens from Home. */
function AfterSettings({ onBack = () => undefined }: { onBack?: () => void }) {
  const { known } = useProfileSettings();
  return known ? <SettingsScreen onBack={onBack} {...launchProps()} /> : null;
}

/** Mounts the screen at once, before any of the profile's settings has answered. */
function openAtOnce() {
  renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
    lang: undefined,
    session: signedInSession(),
  });
}

/** The screen with no profile open: no setting is asked, and the sections that hold profile rows are gone. */
function renderWithoutProfile() {
  renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
    lang: undefined,
  });
}
afterEach(() => restoreRegistry());

const pill = (name: string) => screen.getByRole('radio', { name });
const group = (id: string) => within(screen.getByTestId(id));
const sectionList = () => within(screen.getByRole('navigation'));
const sectionButton = (name: string) => sectionList().getByRole('button', { name });
const shownSection = () =>
  sectionList()
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-current') === 'page')
    .map((button) => button.textContent);

/** OK on a section: its rows show, and the focus stays on its entry. */
async function showSection(name: string) {
  await selectSection(await screen.findByRole('button', { name }));
}

/** Shows the TV section and puts the focus on the marked pill of its first row, the launch row. */
async function enterTvRows() {
  await showSection('This TV');
  await pressKey(KEY.right);
  await waitFor(() => expect(pill('Every time')).toHaveFocus());
}

/** The same, then one row down: the time display row's marked pill. */
async function toTvRows() {
  await enterTvRows();
  await pressKey(KEY.down);
  await waitFor(() => expect(pill('Combined')).toHaveFocus());
}

/** Walks from the TV section's first row (time display) down to the rewind row. */
async function toRewind() {
  await toTvRows();
  await pressKey(KEY.down);
  await waitFor(() => expect(pill('7 s')).toHaveFocus());
}

describe('SettingsScreen About Chute', () => {
  it('shows the project license and source URL and QR without a profile', async () => {
    renderWithoutProfile();
    await showSection('About Chute');
    const pane = within(screen.getByTestId('settings-pane-about'));
    expect(pane.getByText('MPL-2.0', { exact: false })).toBeInTheDocument();
    expect(pane.getByText('https://github.com/Thazzr/chute', { exact: false })).toBeInTheDocument();
    expect(
      pane.getByRole('img', { name: 'QR code for the source repository' }),
    ).toBeInTheDocument();
    expect(pane.getByRole('img', { name: 'TMDB' })).toBeInTheDocument();
  });

  it('opens the notices with OK and returns focus with Back and Close', async () => {
    await setup();
    await showSection('About Chute');
    const entry = screen.getByRole('button', { name: 'Third-party notices' });
    await pressKey(KEY.right);
    await waitFor(() => expect(entry).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
    for (const leave of [KEY.back, KEY.enter]) {
      await pressKey(KEY.enter);
      const dialog = await screen.findByRole('dialog', { name: 'Third-party notices' });
      expect(within(dialog).getByTestId('synopsis-full').textContent).toBe(__THIRD_PARTY_NOTICES__);
      await waitFor(() =>
        expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus(),
      );
      await pressKey(leave);
      await waitFor(() => expect(entry).toHaveFocus());
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    await pressKey(KEY.back);
    await waitFor(() => expect(sectionButton('About Chute')).toHaveFocus());
  });
});

describe('SettingsScreen sections', () => {
  it('shows the title and the section list: Language & Subtitles, This TV and About Chute', async () => {
    await setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(
      sectionList()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Language & Subtitles', 'This TV', 'About Chute']);
  });

  it('shows the rows of the first section at first, the app language on top', async () => {
    await setup();
    expect(screen.getByRole('heading', { level: 2, name: 'Language & Subtitles' })).toBeVisible();
    expect(
      screen
        .getAllByRole('radiogroup')
        .map((g) => g.getAttribute('data-testid'))
        .slice(0, 1),
    ).toEqual(['settings-language']);
  });

  it('shows only This TV and About Chute without a profile, whose settings are not asked', () => {
    renderWithoutProfile();
    expect(
      sectionList()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['This TV', 'About Chute']);
    expect(screen.queryByTestId('settings-language')).toBeNull();
  });

  it('labels each row of pills in This TV and starts with the pause QR code on', async () => {
    await setup();
    await showSection('This TV');
    const pane = within(screen.getByTestId('settings-pane-tv'));
    const rows = pane.getAllByRole('radiogroup');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toHaveAccessibleName('Profile at launch');
    expect(rows[1]).toHaveAccessibleName('Time display in the player');
    expect(rows[2]).toHaveAccessibleName('Rewind on resume');
    expect(rows[3]).toHaveAccessibleName('Still watching?');
    expect(rows[4]).toHaveAccessibleName('Less motion');
    const qr = pane.getByRole('radiogroup', { name: /QR/i });
    expect(within(qr).getByRole('radio', { name: 'On' })).toBeChecked();
  });

  it('keeps the section heading and the scope lines out of the focus order', async () => {
    await setup();
    const heading = screen.getByRole('heading', { level: 2, name: 'Language & Subtitles' });
    expect(heading).not.toHaveAttribute('data-focus-key');
    expect(screen.getAllByText('Applies to this profile on all devices')[0]).not.toHaveAttribute(
      'data-focus-key',
    );
    // Every focusable on the screen is a section entry or a pill.
    for (const el of document.querySelectorAll('[data-focus-key]')) {
      expect(el.getAttribute('role') ?? el.tagName).toMatch(/radio|BUTTON/);
    }
  });

  it('says on every row what it applies to: the profile or only this TV', async () => {
    await setup();
    const scopeOf = (id: string) =>
      screen.getByTestId(id).closest('.settings-row')?.querySelector('.settings-scope')
        ?.textContent;
    expect(scopeOf('settings-language')).toBe('Applies to this profile on all devices');
    await showSection('This TV');
    expect(scopeOf('settings-launch')).toBe('Applies only to this TV');
    expect(scopeOf('settings-time')).toBe('Applies only to this TV');
    expect(scopeOf('settings-rewind')).toBe('Applies only to this TV');
    expect(scopeOf('settings-still-watching')).toBe('Applies only to this TV');
  });

  it('Back on the list leaves the screen, once', async () => {
    const { onBack } = await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('SettingsScreen focus', () => {
  it('opens with the focus on the first section, without a key press', async () => {
    await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
  });

  it('Down and Up in the list move the focus only: the selected section stays shown and marked', async () => {
    await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Language & Subtitles');
    expect(screen.getByTestId('settings-language')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-time')).toBeNull();
    await pressKey(KEY.up);
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
  });

  it('Up on the first section and Down on the last stay in the list', async () => {
    await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.up);
    expect(sectionButton('Language & Subtitles')).toHaveFocus();
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('About Chute')).toHaveFocus());
    await pressKey(KEY.down);
    expect(sectionButton('About Chute')).toHaveFocus();
  });

  it('Right enters the rows on the first row, on its marked pill, and the section stays marked', async () => {
    await setup({ values: { 'ui.app_language': 'de' }, lang: 'de' });
    await waitFor(() => expect(sectionButton('Sprache & Untertitel')).toHaveFocus());
    await waitFor(() => expect(pill('Deutsch')).toHaveAttribute('aria-checked', 'true'));
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Deutsch')).toHaveFocus());
    expect(shownSection()).toEqual(['Sprache & Untertitel']);
  });

  it('OK on a section shows its rows, moves the mark to it and keeps the focus on it', async () => {
    await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(sectionButton('This TV')).toHaveFocus();
    expect(shownSection()).toEqual(['This TV']);
    // Selected and focused: the look of both states keys on the class and the focus.
    expect(sectionButton('This TV')).toHaveClass('selected');
    expect(sectionButton('Language & Subtitles')).not.toHaveClass('selected');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('This TV');
    expect(screen.getByTestId('settings-time')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-language')).toBeNull();
  });

  it('Right from a section that is not selected enters the rows of the selected one, and Left and Back return to that', async () => {
    const { onBack } = await setup();
    for (const leave of [KEY.left, KEY.back]) {
      await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
      await pressKey(KEY.down);
      await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
      await pressKey(KEY.right);
      await waitFor(() => expect(pill('Match device')).toHaveFocus());
      expect(shownSection()).toEqual(['Language & Subtitles']);
      await pressKey(leave);
    }
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(onBack).not.toHaveBeenCalled();
  });

  it("Left from a row's left edge returns to the shown section; inside a pill row it moves between pills", async () => {
    await setup();
    await toTvRows();
    await pressKey(KEY.right);
    expect(pill('Position / length')).toHaveFocus();
    await pressKey(KEY.left);
    expect(pill('Combined')).toHaveFocus();
    await pressKey(KEY.left);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(shownSection()).toEqual(['This TV']);
  });

  it('Right on the last pill of a row stays on it', async () => {
    await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('English')).toHaveFocus());
    await pressKey(KEY.right);
    expect(pill('English')).toHaveFocus();
  });

  it('marks only the shown section entry as selected while the focus is in its rows', async () => {
    await setup();
    await toTvRows();
    expect(sectionButton('This TV')).toHaveClass('selected');
    expect(sectionButton('Language & Subtitles')).not.toHaveClass('selected');
  });

  it('Right on the last pill of a row below the first stays on that pill', async () => {
    await setup();
    await toRewind();
    for (let i = 0; i < 4; i += 1) await pressKey(KEY.right);
    await waitFor(() => expect(pill('30 s')).toHaveFocus());
    await pressKey(KEY.right);
    expect(pill('30 s')).toHaveFocus();
  });

  it('Back in the rows returns to the shown section and does not leave the screen', async () => {
    const { onBack } = await setup();
    await toTvRows();
    await pressKey(KEY.down);
    await pressKey(KEY.back);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(onBack).not.toHaveBeenCalled();
    await pressKey(KEY.back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('Up on the first row and Down on the last stay where they are', async () => {
    await setup();
    await enterTvRows();
    await pressKey(KEY.up);
    expect(pill('Every time')).toHaveFocus();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    const lessMotion = group('settings-less-motion').getByRole('radio', { name: 'Off' });
    await waitFor(() => expect(lessMotion).toHaveFocus());
    await pressKey(KEY.down);
    const qr = within(screen.getByRole('radiogroup', { name: /QR/i }));
    await waitFor(() => expect(qr.getByRole('radio', { name: 'On' })).toHaveFocus());
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(screen.getByTestId('settings-log')).toHaveFocus());
    await pressKey(KEY.down);
    expect(screen.getByTestId('settings-log')).toHaveFocus();
  });

  it('Down and Up walk the rows in order, onto the selected pill of each', async () => {
    await setup();
    await toTvRows();
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('7 s')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('3')).toHaveFocus());
    await pressKey(KEY.up);
    await waitFor(() => expect(pill('7 s')).toHaveFocus());
    await pressKey(KEY.up);
    await waitFor(() => expect(pill('Combined')).toHaveFocus());
  });

  it('enters a row on its selected pill, not on the one highlighted last', async () => {
    await setup();
    await toTvRows();
    await pressKey(KEY.right);
    expect(pill('Position / length')).toHaveFocus();
    expect(pill('Combined')).toHaveClass('selected');
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('7 s')).toHaveFocus());
    await pressKey(KEY.up);
    await waitFor(() => expect(pill('Combined')).toHaveFocus());
  });

  it('remembers the row that had the focus per section: back from the list it lands there again', async () => {
    await setup();
    await toTvRows();
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('7 s')).toHaveFocus());
    await pressKey(KEY.back);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('7 s')).toHaveFocus());
    // Another section has its own memory (its first row), and This TV keeps its own.
    await pressKey(KEY.back);
    await pressKey(KEY.up);
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.enter);
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Match device')).toHaveFocus());
    await pressKey(KEY.back);
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    await pressKey(KEY.enter);
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('7 s')).toHaveFocus());
  });

  it('the pointer over a section moves the focus only, a click selects it and leaves the focus there', async () => {
    await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    fireEvent.mouseMove(sectionButton('This TV'));
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
    expect(screen.getByTestId('settings-language')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-time')).toBeNull();
    fireEvent.click(sectionButton('This TV'));
    await screen.findByTestId('settings-time');
    expect(shownSection()).toEqual(['This TV']);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(sectionButton('This TV')).toHaveFocus();
  });

  it('a layout change that puts a section under a resting pointer neither focuses nor selects it', async () => {
    await setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    // What Chromium fires when the layout moves under a cursor that rests.
    fireEvent.mouseEnter(sectionButton('This TV'));
    fireEvent.mouseOver(sectionButton('This TV'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(sectionButton('Language & Subtitles')).toHaveFocus();
    expect(shownSection()).toEqual(['Language & Subtitles']);
  });
});

describe('SettingsScreen scrolling', () => {
  const originals = {
    offsetTop: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop'),
    offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight'),
    clientHeight: Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight'),
  };
  afterEach(() => {
    for (const [name, proto] of [
      ['offsetTop', HTMLElement.prototype],
      ['offsetHeight', HTMLElement.prototype],
      ['clientHeight', Element.prototype],
    ] as const) {
      const original = originals[name];
      if (original) Object.defineProperty(proto, name, original);
    }
    vi.restoreAllMocks();
  });

  /**
   * A layout for jsdom: a 50 px heading, then rows `height` px high with 50 px between them, in a pane
   * 300 px high. The pills are 50 px high and stand in lines of their own, `line` px apart from the
   * row's top on; with 0 they all stand there.
   */
  function lay(height = 150, line = 0) {
    const row = (el: Element) => el.classList.contains('settings-row');
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        return row(this)
          ? 50 +
              Array.from(this.parentElement!.querySelectorAll('.settings-row')).indexOf(this) *
                (height + 50)
          : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('settings-rows')) return 50 + 4 * (height + 50);
        return row(this) ? height : this.classList.contains('settings-pill') ? 50 : 0;
      },
    });
    Object.defineProperty(Element.prototype, 'clientHeight', {
      configurable: true,
      get(this: Element) {
        return this.classList.contains('settings-pane') ? 300 : 0;
      },
    });
    // The pane stands 100 px down the window.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (!this.classList.contains('settings-pill')) return new DOMRect(0, 100);
      const at = Array.from(this.parentElement!.children).indexOf(this) + 1;
      return new DOMRect(
        0,
        100 + this.closest<HTMLElement>('.settings-row')!.offsetTop + line * at,
        0,
        50,
      );
    });
  }
  const rows = () => screen.getByTestId('settings-pane-tv');

  it('scrolls the rows by a transform to bring the focused row into the pane, and back', async () => {
    lay();
    await setup();
    await enterTvRows();
    expect(rows().style.transform).toBe('translateY(0px)');
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('3')).toHaveFocus());
    // The fourth row ends at 800; with its 24 px margin it sits at the pane's bottom edge.
    expect(rows().style.transform).toBe('translateY(-524px)');
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    await waitFor(() => expect(pill('Every time')).toHaveFocus());
    expect(rows().style.transform).toBe('translateY(0px)');
  });

  it('shows the focused pill of a row taller than the pane, on every line, down and up', async () => {
    lay(600, 180);
    await setup();
    await enterTvRows();
    // The second pill, which ends at 460; with its 24 px margin it sits at the pane's bottom edge.
    expect(rows().style.transform).toBe('translateY(-184px)');
    await pressKey(KEY.left);
    expect(rows().style.transform).toBe('translateY(-4px)');
    await pressKey(KEY.down);
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Position / length')).toHaveFocus());
    expect(rows().style.transform).toBe('translateY(-834px)');
    await pressKey(KEY.up);
    await waitFor(() => expect(pill('Every time')).toHaveFocus());
    expect(rows().style.transform).toBe('translateY(-184px)');
  });

  it('does not scroll for the pointer', async () => {
    lay();
    await setup();
    await showSection('This TV');
    fireEvent.mouseMove(pill('3'));
    await waitFor(() => expect(pill('3')).toHaveFocus());
    expect(rows().style.transform).toBe('translateY(0px)');
  });

  it('starts every section at the top', async () => {
    lay();
    await setup();
    await toTvRows();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('3')).toHaveFocus());
    await pressKey(KEY.back);
    expect(rows().style.transform).toBe('translateY(-524px)');
    await showSection('Language & Subtitles');
    await showSection('This TV');
    expect(rows().style.transform).toBe('translateY(0px)');
  });
});

describe('SettingsScreen in German', () => {
  it('labels the four time modes with four different texts', async () => {
    await setup({ lang: 'de' });
    await showSection('Dieser TV');
    expect(
      group('settings-time')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Kombiniert', 'Position/Länge', 'Restzeit', 'Endet um']);
  });
});

describe('SettingsScreen still-watching row', () => {
  it('lists its pills, with Never for 0', async () => {
    await setup();
    await showSection('This TV');
    expect(
      group('settings-still-watching')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Never', '1', '2', '3', '5', '10', '20']);
  });

  it('marks 3 by default and stores a pick for this TV', async () => {
    await setup();
    await showSection('This TV');
    expect(pill('3')).toHaveClass('selected');
    fireEvent.click(pill('5'));
    expect(getStillWatchingThreshold()).toBe(5);
    expect(pill('5')).toHaveClass('selected');
    expect(pill('3')).not.toHaveClass('selected');
    expect(window.localStorage.getItem('chute.settings.stillWatchingThreshold')).toBe('5');
  });

  it('Never stores 0, and a stored value is selected when the screen opens', async () => {
    setStillWatchingThreshold(10);
    await setup();
    await showSection('This TV');
    expect(pill('10')).toHaveClass('selected');
    fireEvent.click(pill('Never'));
    expect(getStillWatchingThreshold()).toBe(0);
  });
});

describe('SettingsScreen less motion row', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('starts from what the engine reports, and the choice of this TV outlasts it', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
    }));
    applyLessMotion();
    expect(document.documentElement).toHaveAttribute('data-less-motion', 'true');
    await setup();
    await showSection('This TV');
    const row = group('settings-less-motion');
    expect(row.getByRole('radio', { name: 'On' })).toBeChecked();
    fireEvent.click(row.getByRole('radio', { name: 'Off' }));
    expect(row.getByRole('radio', { name: 'Off' })).toBeChecked();
    expect(document.documentElement).toHaveAttribute('data-less-motion', 'false');
    // What the start of the app does.
    applyLessMotion();
    expect(document.documentElement).toHaveAttribute('data-less-motion', 'false');
  });
});

describe('SettingsScreen rewind row', () => {
  it('lists its pills', async () => {
    await setup();
    await showSection('This TV');
    expect(
      group('settings-rewind')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Off', '5 s', '7 s', '10 s', '15 s', '20 s', '30 s']);
  });

  it('marks the selected pill (7 s by default) and focuses it when the row is entered', async () => {
    await setup();
    await toRewind();
    expect(pill('7 s')).toHaveAttribute('aria-checked', 'true');
    expect(pill('7 s')).toHaveClass('selected');
    expect(pill('10 s')).toHaveAttribute('aria-checked', 'false');
  });

  it('enters on the stored value when it is a choice', async () => {
    setResumeRewind(20);
    await setup();
    await toTvRows();
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('20 s')).toHaveFocus());
    expect(pill('20 s')).toHaveClass('selected');
  });

  it('marks no pill for a stored value that is not a choice, and still applies it', async () => {
    setResumeRewind(12);
    await setup();
    await showSection('This TV');
    expect(group('settings-rewind').queryAllByRole('radio', { checked: true })).toHaveLength(0);
    expect(getResumeRewind()).toBe(12);
  });

  it('arrow keys alone move the highlight and never change the value', async () => {
    await setup();
    await toRewind();
    await pressKey(KEY.right);
    expect(pill('10 s')).toHaveFocus();
    await pressKey(KEY.left);
    await pressKey(KEY.left);
    expect(pill('5 s')).toHaveFocus();
    expect(getResumeRewind()).toBe(7);
    expect(pill('7 s')).toHaveClass('selected');
    expect(pill('5 s')).not.toHaveClass('selected');
  });

  it('Right twice and OK from 7 s selects 15 s and stores it', async () => {
    await setup();
    await toRewind();
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(pill('15 s')).toHaveFocus();
    await pressKey(KEY.enter);
    expect(pill('15 s')).toHaveClass('selected');
    expect(pill('7 s')).not.toHaveClass('selected');
    expect(window.localStorage.getItem('chute.settings.resumeRewindSeconds')).toBe('15');
    expect(getResumeRewind()).toBe(15);
  });

  it('Off stores 0', async () => {
    await setup();
    await showSection('This TV');
    fireEvent.click(group('settings-rewind').getByRole('radio', { name: 'Off' }));
    expect(getResumeRewind()).toBe(0);
    expect(group('settings-rewind').getByRole('radio', { name: 'Off' })).toHaveClass('selected');
  });

  it('hover only moves the highlight; a click selects', async () => {
    await setup();
    await showSection('This TV');
    fireEvent.mouseMove(pill('30 s'));
    await waitFor(() => expect(pill('30 s')).toHaveFocus());
    expect(getResumeRewind()).toBe(7);
    expect(pill('30 s')).not.toHaveClass('selected');
    fireEvent.click(pill('30 s'));
    expect(getResumeRewind()).toBe(30);
    expect(pill('30 s')).toHaveClass('selected');
  });
});

describe('SettingsScreen time display row', () => {
  it('offers the four modes, with Combined selected by default', async () => {
    await setup();
    await showSection('This TV');
    expect(
      group('settings-time')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Combined', 'Position / length', 'Time left', 'End time']);
    expect(pill('Combined')).toHaveAttribute('aria-checked', 'true');
  });

  it('is operated by keyboard: Right to a mode, OK stores it', async () => {
    await setup();
    await toTvRows();
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    expect(pill('Time left')).toHaveFocus();
    // Moving the highlight changes nothing.
    expect(getTimeMode()).toBe('combined');
    await pressKey(KEY.enter);
    expect(getTimeMode()).toBe('remaining');
    expect(pill('Time left')).toHaveClass('selected');
    expect(pill('Combined')).not.toHaveClass('selected');
    // The focus stays on the pill that was pressed.
    expect(pill('Time left')).toHaveFocus();
  });

  it('shows the stored mode as selected', async () => {
    setTimeMode('endsAt');
    await setup();
    await showSection('This TV');
    expect(pill('End time')).toHaveAttribute('aria-checked', 'true');
  });
});

describe('SettingsScreen subtitle appearance row', () => {
  function signedIn(): Session {
    const session = new Session(memoryStorage());
    session.set({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 3600_000,
      user: account,
      profileId: 'p1',
    });
    return session;
  }

  /** Opens the screen once the settings are read, on its Language & Subtitles section. */
  async function open(lang?: 'de') {
    renderWithSilo(<AfterSettings />, {
      lang,
      session: signedIn(),
    });
    await showSection(lang === 'de' ? 'Sprache & Untertitel' : 'Language & Subtitles');
  }

  it('shows when the server knows the key, with a summary of the current look', async () => {
    serveSettings(server, {
      values: { 'playback.subtitle_appearance': { fontSize: 'xlarge', fontColor: '#facc15' } },
    });
    await open();
    const row = await screen.findByRole('button', { name: /Subtitle appearance/ });
    await waitFor(() => expect(row).toHaveTextContent('X-Large · Yellow · Box'));
    // It sits in the Language & Subtitles section, and says it is stored for the profile.
    expect(
      within(screen.getByTestId('settings-pane-language')).getByTestId('settings-subtitles'),
    ).toBe(row);
    expect(row.closest('.settings-row')).toHaveTextContent(
      'Applies to this profile on all devices',
    );
  });

  it('summarizes the default look, and in German', async () => {
    serveSettings(server);
    await open('de');
    await waitFor(() =>
      expect(screen.getByTestId('settings-subtitles-summary')).toHaveTextContent(
        'Groß · Weiß · Box',
      ),
    );
    expect(screen.getByRole('button', { name: /Darstellung der Untertitel/ })).toBeInTheDocument();
  });

  it('is operated by keyboard: OK opens the dialog, Back closes it and the focus returns to the row', async () => {
    serveSettings(server);
    await open();
    const row = await screen.findByTestId('settings-subtitles');
    // The focus stays on the first section; Right enters its rows, the entry is the last of eight.
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Match device')).toHaveFocus());
    for (let i = 0; i < 7; i += 1) await pressKey(KEY.down);
    expect(row).toHaveFocus();
    expect(screen.queryByTestId('subtitle-dialog')).toBeNull();
    await pressKey(KEY.enter);
    const dialog = await screen.findByTestId('subtitle-dialog');
    expect(
      within(dialog).getByRole('heading', { name: 'Subtitle appearance' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('subtitle-dialog-size')).toHaveFocus());
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('subtitle-dialog')).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
    // The navigation's own state: a restore onto the screen leaves the DOM focus on the row, and the
    // arrow keys start from nowhere.
    await restoreDelayPassed();
    expect(getCurrentFocusKey()).toBe('settings-subtitles');
  });

  it('closes only the dialog on Back, not the screen under it', async () => {
    serveSettings(server);
    const onBack = vi.fn();
    renderWithSilo(<SettingsScreen onBack={onBack} {...launchProps()} />, {
      lang: undefined,
      session: signedIn(),
    });
    await showSection('Language & Subtitles');
    const row = await screen.findByTestId('settings-subtitles');
    fireEvent.mouseMove(row);
    await waitFor(() => expect(row).toHaveFocus());
    fireEvent.click(row);
    await screen.findByTestId('subtitle-dialog');
    await pressKey(KEY.back);
    await waitFor(() => expect(screen.queryByTestId('subtitle-dialog')).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
    expect(onBack).not.toHaveBeenCalled();
    // The screen's own Back works again once the dialog is gone: out of the rows, then out of the screen.
    await pressKey(KEY.back);
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(onBack).not.toHaveBeenCalled();
    await pressKey(KEY.back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('is hidden when the server is older than the key', async () => {
    serveSettings(server, { manifestRevision: 0 });
    openAtOnce();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByTestId('settings-subtitles')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull();
    // Nothing of the language section is known either: only This TV is left.
    expect(
      sectionList()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['This TV', 'About Chute']);
  });

  /** Runs `body` with the manifest revision that introduced `key` set to `revision`. */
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

  it('is hidden when the server knows auto-play next but not the subtitle appearance', async () => {
    await introducedAt(['playback.subtitle_appearance'], 30, async () => {
      serveSettings(server, { manifestRevision: 10 });
      await open();
      await showSection('Playback');
      await screen.findByTestId('settings-autoplay');
      await showSection('Language & Subtitles');
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
      expect(screen.queryByTestId('settings-subtitles')).toBeNull();
      expect(screen.getByTestId('settings-audio-language')).toBeInTheDocument();
    });
  });

  it('shows no Playback section for a server that knows only the subtitle appearance, and the first section has the focus', async () => {
    await introducedAt([...PLAYBACK_KEYS, ...APPEARANCE_KEYS, ...HOME_KEYS], 30, async () => {
      serveSettings(server, { manifestRevision: 10 });
      // The screen mounts once the profile's settings are read, as when it opens from Home.
      function AfterSettings() {
        const knows = useServerKnowsSetting('playback.subtitle_appearance');
        const { known } = useProfileSettings();
        return knows && known ? (
          <SettingsScreen onBack={() => undefined} {...launchProps()} />
        ) : null;
      }
      renderWithSilo(<AfterSettings />, { lang: undefined, session: signedIn() });
      const entry = await screen.findByTestId('settings-subtitles');
      expect(
        within(screen.getByTestId('settings-pane-language')).getByTestId('settings-subtitles'),
      ).toBe(entry);
      expect(
        sectionList()
          .getAllByRole('button')
          .map((b) => b.textContent),
      ).toEqual(['Language & Subtitles', 'This TV', 'About Chute']);
      await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    });
  });

  it('is hidden when the capabilities fail or the server has no contract', async () => {
    serveSettings(server, { capabilities: 'fail' });
    openAtOnce();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByTestId('settings-subtitles')).toBeNull();
  });

  it('is hidden without a profile (nothing is asked)', () => {
    renderWithoutProfile();
    expect(screen.queryByTestId('settings-subtitles')).toBeNull();
  });
});

describe('SettingsScreen playback section (auto-play next)', () => {
  const puts: { key: string; scope: string | null; value: unknown }[] = [];
  const deletes: { key: string; scope: string | null }[] = [];
  let putStatus = 200;
  // What the server holds for the profile: a successful profile-scope write lands here, and the
  // test serves it as the effective values, so a read after the write answers what the server would.
  let stored: Record<string, unknown> = {};
  // The effective reads so far, and how many there were when the delete came in.
  let effectiveReads: Request[] = [];
  let readsAtDelete = 0;
  beforeEach(() => {
    puts.length = 0;
    deletes.length = 0;
    putStatus = 200;
    stored = {};
    server.use(
      http.put(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request, params }) => {
        const body = (await request.json()) as { value: unknown };
        const scope = new URL(request.url).searchParams.get('scope');
        puts.push({ key: String(params.key), scope, value: body.value });
        if (putStatus !== 200) return new HttpResponse(null, { status: putStatus });
        if (scope === 'profile') stored[String(params.key)] = body.value;
        return HttpResponse.json({
          key: params.key,
          scope: 'profile',
          value: body.value,
          revision: 1,
        });
      }),
      http.delete(`${BASE_URL}/api/v2/settings/values/:key`, ({ request, params }) => {
        readsAtDelete = effectiveReads.length;
        deletes.push({
          key: String(params.key),
          scope: new URL(request.url).searchParams.get('scope'),
        });
        return new HttpResponse(null, { status: 204 });
      }),
    );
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

  function open() {
    renderWithSilo(<SettingsScreen onBack={() => undefined} {...launchProps()} />, {
      lang: undefined,
      session: signedIn(),
    });
  }

  it('lists Playback first and About Chute last, each with the rows that belong to it', async () => {
    serveSettings(server);
    open();
    await showSection('Playback');
    expect(
      sectionList()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      'Playback',
      'Language & Subtitles',
      'Appearance',
      'Home & Libraries',
      'This TV',
      'About Chute',
    ]);
    const section = within(screen.getByTestId('settings-pane-playback'));
    expect(section.getByRole('heading', { level: 2, name: 'Playback' })).toBeInTheDocument();
    expect(section.getByText('Auto-play next episode')).toBeInTheDocument();
    // Every row of the section is the profile's, and says so.
    expect(section.getAllByText('Applies to this profile on all devices').length).toBeGreaterThan(
      1,
    );
    expect(section.queryByText('Applies only to this TV')).toBeNull();
  });

  it('shows a server that knows both profile settings: auto-play, and the subtitle entry next to the language', async () => {
    serveSettings(server);
    open();
    await showSection('Language & Subtitles');
    const entry = await screen.findByTestId('settings-subtitles');
    expect(entry.closest('.settings-row')).toHaveTextContent(
      'Applies to this profile on all devices',
    );
    expect(screen.getByTestId('settings-language').closest('.settings-row')).toHaveTextContent(
      'Applies to this profile on all devices',
    );
    await waitFor(() => expect(sectionList().getAllByRole('button')).toHaveLength(6));
  });

  it('reads the effective value: On by default', async () => {
    serveSettings(server);
    open();
    await showSection('Playback');
    const row = await screen.findByTestId('settings-autoplay');
    expect(within(row).getByRole('radio', { name: 'On' })).toHaveAttribute('aria-checked', 'true');
    expect(within(row).getByRole('radio', { name: 'Off' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('shows Off when the effective value is false', async () => {
    serveSettings(server, { values: { 'playback.auto_play_next': false } });
    open();
    await showSection('Playback');
    const row = await screen.findByTestId('settings-autoplay');
    await waitFor(() =>
      expect(within(row).getByRole('radio', { name: 'Off' })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    );
  });

  it("writes the key at the profile scope on a click, then drops this TV's own value", async () => {
    // The server stores the write, so the effective read after the delete answers what it wrote.
    const calls = serveSettings(server, {
      values: stored,
      sources: { 'playback.auto_play_next': 'profile_device' },
    });
    stored['playback.auto_play_next'] = true;
    effectiveReads = calls.effective;
    open();
    await showSection('Playback');
    const row = await screen.findByTestId('settings-autoplay');
    fireEvent.click(within(row).getByRole('radio', { name: 'Off' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ key: 'playback.auto_play_next', scope: 'profile', value: false });
    // The device row would outrank the profile's: it goes, as in the web app.
    await waitFor(() => expect(deletes).toHaveLength(1));
    expect(deletes[0]).toEqual({ key: 'playback.auto_play_next', scope: 'profile_device' });
    // The delete is followed by a refetch of the effective values; the row must survive it.
    await waitFor(() => expect(calls.effective.length).toBeGreaterThan(readsAtDelete));
    await waitFor(() =>
      expect(within(row).getByRole('radio', { name: 'Off' })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    );
  });

  it("opens on the row's selected pill when the server's capability is already known", async () => {
    serveSettings(server, { values: { 'playback.preferred_quality': '1080p' } });
    // The screen mounts once the profile's settings are read, as when it opens from Home.
    function AfterSettings() {
      const knows = useServerKnowsSetting('playback.preferred_quality');
      const { known } = useProfileSettings();
      return knows && known ? <SettingsScreen onBack={() => undefined} {...launchProps()} /> : null;
    }
    renderWithSilo(<AfterSettings />, { lang: undefined, session: signedIn() });
    const row = within(await screen.findByTestId('settings-quality'));
    // Playback is the first section, so the screen opens on it; Right enters its first row on the saved pill.
    await waitFor(() => expect(sectionButton('Playback')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(row.getByRole('radio', { name: '1080p' })).toHaveFocus());
  });

  it('starts on the first section once the profile settings arrive after a cold start', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    serveSettings(server, { gate });
    openAtOnce();
    // Nothing of the profile is known yet: only This TV is there, and it has the focus.
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Language & Subtitles' })).toBeNull();
    release();
    await screen.findByRole('button', { name: 'Playback' });
    await screen.findByRole('button', { name: 'Language & Subtitles' });
    await waitFor(() => expect(sectionButton('Playback')).toHaveFocus());
    expect(shownSection()).toEqual(['Playback']);
    expect(screen.getByTestId('settings-pane-playback')).toBeInTheDocument();
  });

  it('keeps the focus in the rows where the viewer moved when the sections appear', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    serveSettings(server, { gate });
    openAtOnce();
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Every time')).toHaveFocus());
    release();
    await screen.findByRole('button', { name: 'Playback' });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    expect(pill('Every time')).toHaveFocus();
    expect(shownSection()).toEqual(['This TV']);
  });

  /** Shows Playback, optionally enters its row, then the server stops knowing the setting. */
  async function playbackVanishes(enterRows: boolean) {
    serveSettings(server);
    const { queryClient } = renderWithSilo(
      <SettingsScreen onBack={() => undefined} {...launchProps()} />,
      {
        lang: undefined,
        session: signedIn(),
      },
    );
    await showSection('Playback');
    await screen.findByTestId('settings-autoplay');
    if (enterRows) {
      await pressKey(KEY.right);
      await waitFor(() => expect(pill('Auto')).toHaveFocus());
    }
    serveSettings(server, { manifestRevision: 0 });
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull());
  }

  it('moves the shown section and the focus in its rows to the first section when it disappears', async () => {
    await playbackVanishes(true);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(shownSection()).toEqual(['This TV']);
    expect(screen.getByTestId('settings-time')).toBeInTheDocument();
  });

  it('does the same when the focus was on the vanishing section in the list', async () => {
    await playbackVanishes(false);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(shownSection()).toEqual(['This TV']);
  });

  it('is operated by keyboard: OK on a focused pill saves it', async () => {
    serveSettings(server, {
      values: { 'playback.auto_play_next': true },
      sources: { 'playback.auto_play_next': 'profile_device' },
    });
    open();
    await showSection('Playback');
    await screen.findByTestId('settings-autoplay');
    // Right enters the first row; Down eleven times reaches the auto-play row, on its selected pill.
    await pressKey(KEY.right);
    for (let i = 0; i < 11; i += 1) await pressKey(KEY.down);
    await waitFor(() =>
      expect(group('settings-autoplay').getByRole('radio', { name: 'On' })).toHaveFocus(),
    );
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.value).toBe(false);
    // The save ends with dropping this TV's own value: wait for it, or it lands in the next test.
    await waitFor(() => expect(deletes).toHaveLength(1));
  });

  it('keeps the shown value when the write fails', async () => {
    serveSettings(server);
    putStatus = 500;
    open();
    await showSection('Playback');
    const row = await screen.findByTestId('settings-autoplay');
    fireEvent.click(within(row).getByRole('radio', { name: 'Off' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(within(row).getByRole('radio', { name: 'On' })).toHaveAttribute('aria-checked', 'true');
    expect(deletes).toHaveLength(0);
  });

  it('is hidden when the server is older than the key, or has no contract', async () => {
    serveSettings(server, { manifestRevision: 0 });
    open();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull();
    expect(screen.queryByTestId('settings-autoplay')).toBeNull();
  });

  it('is hidden without a profile (nothing is asked)', () => {
    renderWithoutProfile();
    expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull();
  });
});
