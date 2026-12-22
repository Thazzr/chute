import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLanguageSetting, setLanguageSetting } from '../../i18n/languageSetting';
import { getResumeRewind, setResumeRewind } from '../../playback/resumeRewind';
import {
  getStillWatchingThreshold,
  setStillWatchingThreshold,
} from '../../playback/upnext/stillWatching';
import { getTimeMode, setTimeMode } from '../../playback/timeDisplay';
import { Session } from '../../api/session';
import { BASE_URL, account } from '../../test/apiFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { PROFILE_SETTINGS, useProfileSettings, useServerKnowsSetting } from './profileSettings';
import { SettingsScreen } from './SettingsScreen';

beforeEach(() => {
  window.localStorage.clear();
  act(() => setLanguageSetting('auto'));
});

function setup() {
  const onBack = vi.fn();
  const view = renderWithSilo(<SettingsScreen onBack={onBack} />, { lang: undefined });
  return { onBack, ...view };
}

const pill = (name: string) => screen.getByRole('radio', { name });
const group = (id: string) => within(screen.getByTestId(id));
const sectionList = () => within(screen.getByRole('navigation'));
const sectionButton = (name: string) => sectionList().getByRole('button', { name });
const shownSection = () =>
  sectionList()
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-current') === 'true')
    .map((button) => button.textContent);

/** The pointer moves over a section: it takes the focus and its rows show. */
async function showSection(name: string) {
  const button = await screen.findByRole('button', { name });
  fireEvent.mouseMove(button);
  await waitFor(() => expect(button).toHaveAttribute('aria-current', 'true'));
}

/** Shows the TV section and puts the focus in its rows, on the first row's marked pill. */
async function toTvRows() {
  await showSection('This TV');
  await pressKey(KEY.right);
  await waitFor(() => expect(pill('Combined')).toHaveFocus());
}

/** Walks from the TV section's first row (time display) down to the rewind row. */
async function toRewind() {
  await toTvRows();
  await pressKey(KEY.down);
  await waitFor(() => expect(pill('7 s')).toHaveFocus());
}

describe('SettingsScreen sections', () => {
  it('shows the title and the section list: Language & Subtitles and This TV without a profile', () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(
      sectionList()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Language & Subtitles', 'This TV']);
  });

  it('shows the rows of the first section at first: the app language only, without a profile', () => {
    setup();
    expect(screen.getByRole('heading', { level: 2, name: 'Language & Subtitles' })).toBeVisible();
    expect(screen.getAllByRole('radiogroup').map((g) => g.getAttribute('data-testid'))).toEqual([
      'settings-language',
    ]);
    expect(screen.queryByTestId('settings-subtitles')).toBeNull();
  });

  it('puts the three rows in the This TV section: time display, rewind, still watching', async () => {
    setup();
    await showSection('This TV');
    expect(screen.getAllByRole('radiogroup').map((g) => g.getAttribute('data-testid'))).toEqual([
      'settings-time',
      'settings-rewind',
      'settings-still-watching',
    ]);
    expect(screen.getAllByRole('radiogroup').map((g) => g.getAttribute('aria-labelledby'))).toEqual(
      ['settings-time-label', 'settings-rewind-label', 'settings-still-watching-label'],
    );
    const pane = within(screen.getByTestId('settings-pane-tv'));
    expect(pane.getByText('Time display in the player')).toBeInTheDocument();
    expect(pane.getByText('Rewind on resume')).toBeInTheDocument();
    expect(pane.getByText('Still watching?')).toBeInTheDocument();
  });

  it('keeps the section heading and the scope lines out of the focus order', () => {
    setup();
    const heading = screen.getByRole('heading', { level: 2, name: 'Language & Subtitles' });
    expect(heading).not.toHaveAttribute('data-focus-key');
    expect(screen.getByText('Applies only to this TV')).not.toHaveAttribute('data-focus-key');
    // Every focusable on the screen is a section entry or a pill.
    for (const el of document.querySelectorAll('[data-focus-key]')) {
      expect(el.getAttribute('role') ?? el.tagName).toMatch(/radio|BUTTON/);
    }
  });

  it('says on every row what it applies to: the profile or only this TV', async () => {
    setup();
    const scopeOf = (id: string) =>
      screen.getByTestId(id).closest('.settings-row')?.querySelector('.settings-scope')
        ?.textContent;
    expect(scopeOf('settings-language')).toBe('Applies only to this TV');
    await showSection('This TV');
    expect(scopeOf('settings-time')).toBe('Applies only to this TV');
    expect(scopeOf('settings-rewind')).toBe('Applies only to this TV');
    expect(scopeOf('settings-still-watching')).toBe('Applies only to this TV');
  });

  it('Back on the list leaves the screen, once', async () => {
    const { onBack } = setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('SettingsScreen focus', () => {
  it('opens with the focus on the first section, without a key press', async () => {
    setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
  });

  it('Down in the list shows the next section at once and marks it, Up goes back', async () => {
    setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(shownSection()).toEqual(['This TV']);
    expect(screen.getByTestId('settings-time')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-language')).toBeNull();
    await pressKey(KEY.up);
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
    expect(screen.getByTestId('settings-language')).toBeInTheDocument();
  });

  it('Up on the first section and Down on the last stay in the list', async () => {
    setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.up);
    expect(sectionButton('Language & Subtitles')).toHaveFocus();
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    await pressKey(KEY.down);
    expect(sectionButton('This TV')).toHaveFocus();
  });

  it('Right enters the rows on the first row, on its marked pill, and the section stays marked', async () => {
    setLanguageSetting('de');
    setup();
    await waitFor(() => expect(sectionButton('Sprache & Untertitel')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Deutsch')).toHaveFocus());
    expect(shownSection()).toEqual(['Sprache & Untertitel']);
  });

  it('OK on a section enters its rows like Right', async () => {
    setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.enter);
    await waitFor(() => expect(pill('Automatic (like the TV)')).toHaveFocus());
  });

  it("Left from a row's left edge returns to the shown section; inside a pill row it moves between pills", async () => {
    setup();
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
    setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('English')).toHaveFocus());
    await pressKey(KEY.right);
    expect(pill('English')).toHaveFocus();
  });

  it('marks only the shown section entry as selected while the focus is in its rows', async () => {
    setup();
    await toTvRows();
    expect(sectionButton('This TV')).toHaveClass('selected');
    expect(sectionButton('Language & Subtitles')).not.toHaveClass('selected');
  });

  it('Right on the last pill of a row below the first stays on that pill', async () => {
    setup();
    await toRewind();
    for (let i = 0; i < 4; i += 1) await pressKey(KEY.right);
    await waitFor(() => expect(pill('30 s')).toHaveFocus());
    await pressKey(KEY.right);
    expect(pill('30 s')).toHaveFocus();
  });

  it('a click on a section that was not hovered shows it and enters its rows', async () => {
    setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    fireEvent.click(sectionButton('This TV'));
    await waitFor(() => expect(pill('Combined')).toHaveFocus());
    expect(shownSection()).toEqual(['This TV']);
  });

  it('Back in the rows returns to the shown section and does not leave the screen', async () => {
    const { onBack } = setup();
    await toTvRows();
    await pressKey(KEY.down);
    await pressKey(KEY.back);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(onBack).not.toHaveBeenCalled();
    await pressKey(KEY.back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('Up on the first row and Down on the last stay where they are', async () => {
    setup();
    await toTvRows();
    await pressKey(KEY.up);
    expect(pill('Combined')).toHaveFocus();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('3')).toHaveFocus());
    await pressKey(KEY.down);
    expect(pill('3')).toHaveFocus();
  });

  it('Down and Up walk the rows in order, onto the selected pill of each', async () => {
    setup();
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
    setup();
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
    setup();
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
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Automatic (like the TV)')).toHaveFocus());
    await pressKey(KEY.back);
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('7 s')).toHaveFocus());
  });

  it('the pointer over a section shows its rows without entering them, a click enters them', async () => {
    setup();
    await showSection('This TV');
    expect(sectionButton('This TV')).toHaveFocus();
    expect(screen.getByTestId('settings-time')).toBeInTheDocument();
    // The navigation measures a group at most every 16 ms; a click a moment after the hover is rare.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    fireEvent.click(sectionButton('This TV'));
    await waitFor(() => expect(pill('Combined')).toHaveFocus());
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
  });

  /** A layout for jsdom: a 50 px heading, then rows 150 px high at a 200 px pitch, in a pane 300 px high. */
  function lay() {
    const row = (el: HTMLElement) => el.classList.contains('settings-row');
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        return row(this)
          ? 50 +
              Array.from(this.parentElement!.querySelectorAll('.settings-row')).indexOf(this) * 200
          : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return row(this) ? 150 : this.classList.contains('settings-rows') ? 700 : 0;
      },
    });
    Object.defineProperty(Element.prototype, 'clientHeight', {
      configurable: true,
      get(this: Element) {
        return this.classList.contains('settings-pane') ? 300 : 0;
      },
    });
  }
  const rows = () => screen.getByTestId('settings-pane-tv');

  it('scrolls the rows by a transform to bring the focused row into the pane, and back', async () => {
    lay();
    setup();
    await toTvRows();
    expect(rows().style.transform).toBe('translateY(0px)');
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('3')).toHaveFocus());
    // The third row ends at 600; with its 24 px margin it sits at the pane's bottom edge.
    expect(rows().style.transform).toBe('translateY(-324px)');
    await pressKey(KEY.up);
    await pressKey(KEY.up);
    await waitFor(() => expect(pill('Combined')).toHaveFocus());
    expect(rows().style.transform).toBe('translateY(0px)');
  });

  it('does not scroll for the pointer', async () => {
    lay();
    setup();
    await showSection('This TV');
    fireEvent.mouseMove(pill('3'));
    await waitFor(() => expect(pill('3')).toHaveFocus());
    expect(rows().style.transform).toBe('translateY(0px)');
  });

  it('starts every section at the top', async () => {
    lay();
    setup();
    await toTvRows();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('3')).toHaveFocus());
    await pressKey(KEY.back);
    await pressKey(KEY.up);
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(sectionButton('This TV')).toHaveFocus());
    expect(rows().style.transform).toBe('translateY(0px)');
  });
});

describe('SettingsScreen in German', () => {
  it('labels the four time modes with four different texts', async () => {
    setLanguageSetting('de');
    setup();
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
    setup();
    await showSection('This TV');
    expect(
      group('settings-still-watching')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Never', '1', '2', '3', '5', '10', '20']);
  });

  it('marks 3 by default and stores a pick for this TV', async () => {
    setup();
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
    setup();
    await showSection('This TV');
    expect(pill('10')).toHaveClass('selected');
    fireEvent.click(pill('Never'));
    expect(getStillWatchingThreshold()).toBe(0);
  });
});

describe('SettingsScreen rewind row', () => {
  it('lists its pills', async () => {
    setup();
    await showSection('This TV');
    expect(
      group('settings-rewind')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Off', '5 s', '7 s', '10 s', '15 s', '20 s', '30 s']);
  });

  it('marks the selected pill (7 s by default) and focuses it when the row is entered', async () => {
    setup();
    await toRewind();
    expect(pill('7 s')).toHaveAttribute('aria-checked', 'true');
    expect(pill('7 s')).toHaveClass('selected');
    expect(pill('10 s')).toHaveAttribute('aria-checked', 'false');
  });

  it('enters on the stored value when it is a choice', async () => {
    setResumeRewind(20);
    setup();
    await toTvRows();
    await pressKey(KEY.down);
    await waitFor(() => expect(pill('20 s')).toHaveFocus());
    expect(pill('20 s')).toHaveClass('selected');
  });

  it('marks no pill for a stored value that is not a choice, and still applies it', async () => {
    setResumeRewind(12);
    setup();
    await showSection('This TV');
    expect(group('settings-rewind').queryAllByRole('radio', { checked: true })).toHaveLength(0);
    expect(getResumeRewind()).toBe(12);
  });

  it('arrow keys alone move the highlight and never change the value', async () => {
    setup();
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
    setup();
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
    setup();
    await showSection('This TV');
    fireEvent.click(pill('Off'));
    expect(getResumeRewind()).toBe(0);
    expect(pill('Off')).toHaveClass('selected');
  });

  it('hover only moves the highlight; a click selects', async () => {
    setup();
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
    setup();
    await showSection('This TV');
    expect(
      group('settings-time')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Combined', 'Position / length', 'Time left', 'End time']);
    expect(pill('Combined')).toHaveAttribute('aria-checked', 'true');
  });

  it('is operated by keyboard: Right to a mode, OK stores it', async () => {
    setup();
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
    setup();
    await showSection('This TV');
    expect(pill('End time')).toHaveAttribute('aria-checked', 'true');
  });
});

describe('SettingsScreen language row', () => {
  it('offers Automatic, Deutsch and English, each language in its own words', () => {
    setup();
    expect(
      group('settings-language')
        .getAllByRole('radio')
        .map((p) => p.textContent),
    ).toEqual(['Automatic (like the TV)', 'Deutsch', 'English']);
    expect(pill('Automatic (like the TV)')).toHaveAttribute('aria-checked', 'true');
  });

  it('is operated by keyboard: OK on Deutsch switches the whole screen at once, focus stays', async () => {
    setup();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Automatic (like the TV)')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Deutsch')).toHaveFocus());
    await pressKey(KEY.enter);
    expect(getLanguageSetting()).toBe('de');
    expect(window.localStorage.getItem('chute.settings.language')).toBe('de');
    // Visible texts are German now, and the option labels keep their own language.
    expect(screen.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Sprache & Untertitel' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Gilt nur für diesen TV')).toBeInTheDocument();
    expect(screen.getByText('Sprache', { selector: '.settings-name' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Automatisch (wie Fernseher)' })).toBeInTheDocument();
    expect(pill('Deutsch')).toHaveClass('selected');
    expect(pill('English')).toBeInTheDocument();
    expect(pill('Deutsch')).toHaveFocus();
    // And back.
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(pill('English')).toHaveFocus();
  });

  it('shows the stored language as selected', () => {
    setLanguageSetting('en');
    setup();
    expect(pill('English')).toHaveAttribute('aria-checked', 'true');
  });
});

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

describe('SettingsScreen subtitle appearance row', () => {
  const server = setupServer();
  beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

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

  function open() {
    renderWithSilo(<SettingsScreen onBack={() => undefined} />, {
      lang: undefined,
      session: signedIn(),
    });
  }

  it('shows when the server knows the key, with a summary of the current look', async () => {
    serveSettings(server, {
      values: { 'playback.subtitle_appearance': { fontSize: 'xlarge', fontColor: '#facc15' } },
    });
    open();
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
    setLanguageSetting('de');
    open();
    await waitFor(() =>
      expect(screen.getByTestId('settings-subtitles-summary')).toHaveTextContent(
        'Groß · Weiß · Box',
      ),
    );
    expect(screen.getByRole('button', { name: /Darstellung der Untertitel/ })).toBeInTheDocument();
  });

  it('is operated by keyboard: OK opens the dialog, Back closes it and the focus returns to the row', async () => {
    serveSettings(server);
    open();
    const row = await screen.findByTestId('settings-subtitles');
    // The focus stays on the first section; Right enters its rows, the entry is the last of seven.
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Automatic (like the TV)')).toHaveFocus());
    for (let i = 0; i < 6; i += 1) await pressKey(KEY.down);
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
  });

  it('closes only the dialog on Back, not the screen under it', async () => {
    serveSettings(server);
    const onBack = vi.fn();
    renderWithSilo(<SettingsScreen onBack={onBack} />, { lang: undefined, session: signedIn() });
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
    open();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByTestId('settings-subtitles')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull();
    expect(screen.getByTestId('settings-language')).toBeInTheDocument();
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
      open();
      await showSection('Playback');
      await screen.findByTestId('settings-autoplay');
      await showSection('Language & Subtitles');
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
      expect(screen.queryByTestId('settings-subtitles')).toBeNull();
      expect(screen.getByTestId('settings-language')).toBeInTheDocument();
    });
  });

  it('shows no Playback section for a server that knows only the subtitle appearance, and the first section has the focus', async () => {
    await introducedAt(PLAYBACK_KEYS, 30, async () => {
      serveSettings(server, { manifestRevision: 10 });
      // The screen mounts once the profile's settings are read, as when it opens from Home.
      function AfterSettings() {
        const knows = useServerKnowsSetting('playback.subtitle_appearance');
        const { known } = useProfileSettings();
        return knows && known ? <SettingsScreen onBack={() => undefined} /> : null;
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
      ).toEqual(['Language & Subtitles', 'This TV']);
      await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    });
  });

  it('is hidden when the capabilities fail or the server has no contract', async () => {
    serveSettings(server, { capabilities: 'fail' });
    open();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByTestId('settings-subtitles')).toBeNull();
  });

  it('is hidden without a profile (nothing is asked)', () => {
    setup();
    expect(screen.queryByTestId('settings-subtitles')).toBeNull();
  });
});

describe('SettingsScreen playback section (auto-play next)', () => {
  const server = setupServer();
  beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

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
    renderWithSilo(<SettingsScreen onBack={() => undefined} />, {
      lang: undefined,
      session: signedIn(),
    });
  }

  it('lists Playback first, then Language & Subtitles and This TV, each with the rows that belong to it', async () => {
    serveSettings(server);
    open();
    await showSection('Playback');
    expect(
      sectionList()
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Playback', 'Language & Subtitles', 'This TV']);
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
    const entry = await screen.findByTestId('settings-subtitles');
    expect(entry.closest('.settings-row')).toHaveTextContent(
      'Applies to this profile on all devices',
    );
    expect(screen.getByTestId('settings-language').closest('.settings-row')).toHaveTextContent(
      'Applies only to this TV',
    );
    await waitFor(() => expect(sectionList().getAllByRole('button')).toHaveLength(3));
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
      return knows && known ? <SettingsScreen onBack={() => undefined} /> : null;
    }
    renderWithSilo(<AfterSettings />, { lang: undefined, session: signedIn() });
    const row = within(await screen.findByTestId('settings-quality'));
    // Playback is the first section, so the screen opens on it; Right enters its first row on the saved pill.
    await waitFor(() => expect(sectionButton('Playback')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(row.getByRole('radio', { name: '1080p' })).toHaveFocus());
  });

  it('does not take the focus when the Playback section appears after the screen opened', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    serveSettings(server, { gate });
    open();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull();
    release();
    await screen.findByRole('button', { name: 'Playback' });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    expect(sectionButton('Language & Subtitles')).toHaveFocus();
    expect(shownSection()).toEqual(['Language & Subtitles']);
  });

  it('keeps the focus in the rows where the viewer moved when the section appears', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    serveSettings(server, { gate });
    open();
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.right);
    await waitFor(() => expect(pill('Automatic (like the TV)')).toHaveFocus());
    release();
    await screen.findByRole('button', { name: 'Playback' });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));
    expect(pill('Automatic (like the TV)')).toHaveFocus();
  });

  /** Shows Playback, optionally enters its row, then the server stops knowing the setting. */
  async function playbackVanishes(enterRows: boolean) {
    serveSettings(server);
    const { queryClient } = renderWithSilo(<SettingsScreen onBack={() => undefined} />, {
      lang: undefined,
      session: signedIn(),
    });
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
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
    expect(screen.getByTestId('settings-language')).toBeInTheDocument();
  });

  it('does the same when the focus was on the vanishing section in the list', async () => {
    await playbackVanishes(false);
    await waitFor(() => expect(sectionButton('Language & Subtitles')).toHaveFocus());
    expect(shownSection()).toEqual(['Language & Subtitles']);
  });

  it('is operated by keyboard: OK on a focused pill saves it', async () => {
    serveSettings(server, {
      values: { 'playback.auto_play_next': true },
      sources: { 'playback.auto_play_next': 'profile_device' },
    });
    open();
    await showSection('Playback');
    await screen.findByTestId('settings-autoplay');
    // Right enters the first row; Down nine times reaches the auto-play row, on its selected pill.
    await pressKey(KEY.right);
    for (let i = 0; i < 9; i += 1) await pressKey(KEY.down);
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
    setup();
    expect(screen.queryByRole('button', { name: 'Playback' })).toBeNull();
  });
});
