import { expect, type Page } from '@playwright/test';
import { type FakeOptions } from '../fakeSilo.ts';
import { activate, byKey, DIALOG, LARGE_TEXT, RICH, screenTest, setUpAudits } from './harness.ts';

setUpAudits();

const openSettings = async (page: Page) => {
  await activate(page, byKey(page, 'shell-avatar'));
  await activate(page, byKey(page, 'avatar-menu-settings'));
  await expect(page.getByTestId('settings-nav-language')).toBeVisible();
};
/** The settings screen with the focus entered in one section's rows (OK on its list entry, Right). */
const settingsSection = (section: string) => async (page: Page) => {
  await openSettings(page);
  await activate(page, page.getByTestId(`settings-nav-${section}`));
  await expect(page.getByTestId(`settings-pane-${section}`)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId(`settings-pane-${section}`).locator(':focus')).toHaveCount(1);
};
// Only OK shows another section, and the walk never presses it: the walk of the whole screen
// (`settings`) covers the section list and the rows of the first section, Playback. Every other
// section is a state of its own below, where only its pane is walked.
const pane = (section: string) => `[data-testid="settings-pane-${section}"]`;
screenTest('settings', RICH, openSettings);
screenTest(
  'settings, Language & Subtitles section',
  RICH,
  settingsSection('language'),
  pane('language'),
);
screenTest('settings, This TV section', RICH, settingsSection('tv'), pane('tv'));
screenTest('settings, About Chute section', LARGE_TEXT, settingsSection('about'), pane('about'));
screenTest(
  'settings third-party notices in large text',
  LARGE_TEXT,
  async (page) => {
    await settingsSection('about')(page);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Drittanbieterhinweise' })).toBeVisible();
  },
  DIALOG,
);
for (const [name, row] of [
  ['report', 'settings-report'],
  ['error log', 'settings-log'],
] as const) {
  screenTest(
    `settings ${name} dialog in large text`,
    LARGE_TEXT,
    async (page) => {
      await settingsSection('tv')(page);
      await activate(page, page.getByTestId(row));
      await expect(page.getByRole('dialog')).toBeVisible();
    },
    DIALOG,
  );
}
screenTest(
  'settings bitrate dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-playback'));
    await activate(page, page.getByTestId('settings-bitrate'));
    await expect(page.getByRole('dialog', { name: 'Maximale Bitrate' })).toBeVisible();
  },
  DIALOG,
);
screenTest(
  'settings Show Next Up dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-playback'));
    await activate(page, page.getByTestId('settings-next-up'));
    await expect(page.getByRole('dialog', { name: 'Nächste Folgen anzeigen' })).toBeVisible();
  },
  DIALOG,
);
// The learned-limit row sits under the buffering row only when the server offers one.
screenTest(
  'settings, playback section with a learned limit',
  { ...RICH, learnedLimit: true },
  settingsSection('playback'),
  pane('playback'),
);
screenTest(
  'settings, appearance section with its own title art value',
  { ...RICH, titleArt: true },
  async (page) => {
    await settingsSection('appearance')(page);
    // OK on Off writes this TV's value, and the reset row joins the audit.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-title-art-reset')).toBeVisible();
  },
  pane('appearance'),
);
screenTest(
  'settings, appearance section in large text',
  LARGE_TEXT,
  settingsSection('appearance'),
  pane('appearance'),
);
// The libraries group needs the server's three libraries (numeric ids).
const HOME_LIBRARIES: FakeOptions = { ...RICH, homeLibraries: true };
screenTest(
  'settings, Home & Libraries section',
  { ...HOME_LIBRARIES, arrangeRows: true },
  settingsSection('home'),
  pane('home'),
);
screenTest(
  'settings, Home & Libraries section with its own values',
  HOME_LIBRARIES,
  async (page) => {
    await settingsSection('home')(page);
    // OK on Separate row stores a value, and the reset rows join the audit (the second one after
    // OK on On in its own row).
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-next-up-mode-reset')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-new-episodes-first-reset')).toBeVisible();
  },
  pane('home'),
);
screenTest(
  'settings, Home & Libraries section in large text',
  { ...LARGE_TEXT, homeLibraries: true },
  settingsSection('home'),
  pane('home'),
);
const arrangeRows = async (page: Page) => {
  await openSettings(page);
  await activate(page, page.getByTestId('settings-nav-home'));
  // The entry does not join the rows while the focus is in them, so they are not entered before it shows.
  await activate(page, page.getByTestId('settings-arrange-rows'));
  await expect(page.getByTestId('arrange-rows').locator(':focus')).toHaveCount(1);
};
screenTest(
  'settings, Arrange rows in large text',
  { ...LARGE_TEXT, arrangeRows: true, live: 'allowed' },
  arrangeRows,
);
/** The page of the library whose pill is the last of seven. */
const arrangeLibrary = async (page: Page) => {
  await arrangeRows(page);
  await activate(page, page.getByRole('tab', { name: 'Films of the National Archive' }));
  await expect(page.getByTestId('arrange-row-rec')).toBeVisible();
};
const MANY_LIBRARIES: FakeOptions = { ...LARGE_TEXT, arrangeRows: true, manyLibraries: true };
screenTest('settings, Arrange rows of a library in large text', MANY_LIBRARIES, arrangeLibrary);
screenTest(
  'settings, choice of a banner in large text',
  MANY_LIBRARIES,
  async (page) => {
    await arrangeLibrary(page);
    await activate(page, page.getByTestId('arrange-banner'));
    await expect(page.getByRole('dialog', { name: 'Banner' })).toBeVisible();
  },
  DIALOG,
);
screenTest(
  'settings, question before the rows are reset in large text',
  { ...LARGE_TEXT, arrangeRows: true },
  async (page) => {
    await arrangeRows(page);
    await activate(page, page.getByTestId('arrange-reset'));
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  DIALOG,
);
screenTest('settings, Choose badges in large text', LARGE_TEXT, async (page) => {
  await openSettings(page);
  await activate(page, page.getByTestId('settings-nav-appearance'));
  await activate(page, page.getByTestId('settings-choose-badges'));
  // The first choice, of another style, brings the reset.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('badges-reset')).toBeVisible();
});
// The Connection section exists only where the server offers speed tests. It is walked with the whole
// screen, because its entry in the section list is on no other walk.
screenTest(
  'settings, Connection section',
  { ...RICH, speedTest: true },
  settingsSection('connection'),
);
screenTest(
  'settings language dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-language'));
    await activate(page, page.getByTestId('settings-subtitle-language'));
    await expect(page.getByRole('dialog', { name: 'Untertitelsprache' })).toBeVisible();
  },
  DIALOG,
);
/** Large text with the longest lines: a library that holds all four settings, and several exceptions. */
const OWN_LANGUAGES: FakeOptions = {
  ...LARGE_TEXT,
  homeLibraries: true,
  libraryLanguages: {
    '2': {
      'playback.audio_language': 'x-silo-original',
      'playback.subtitle_language': 'pt-BR',
      'playback.subtitle_mode': 'always',
      'playback.show_forced_subtitles': false,
    },
  },
  languageExceptions: { ja: 'x-silo-original', ko: 'pt-BR', fr: 'en', zh: 'x-silo-original' },
};
const libraryLanguages = async (page: Page) => {
  await settingsSection('home')(page);
  await activate(page, byKey(page, 'settings-library-2-languages'));
  await expect(page.getByRole('dialog', { name: 'More Movies' })).toBeVisible();
};
const exceptionsList = (pill: string) => async (page: Page) => {
  await settingsSection('language')(page);
  await activate(page, byKey(page, `settings-language-exceptions-${pill}`));
  await expect(page.getByRole('dialog')).toBeVisible();
};
for (const [name, open, scope] of [
  ["libraries' own languages", settingsSection('home'), pane('home')],
  ['language exceptions', settingsSection('language'), pane('language')],
  ['library languages dialog', libraryLanguages, DIALOG],
  [
    'library subtitle language list',
    async (page) => {
      await libraryLanguages(page);
      await activate(page, page.getByRole('button', { name: /^Untertitelsprache/ }));
      await expect(page.getByRole('dialog', { name: 'Untertitelsprache' })).toBeVisible();
    },
    // It lies over the library's dialog.
    `${DIALOG}[data-testid*="subtitle_language"]`,
  ],
  ['list of original languages', exceptionsList('add'), DIALOG],
  ['list of an exception', exceptionsList('ja'), DIALOG],
] satisfies [string, (page: Page) => Promise<void>, string][]) {
  screenTest(`settings, ${name} in large text`, OWN_LANGUAGES, open, scope);
}
screenTest(
  'settings subtitle appearance dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-language'));
    await activate(page, page.getByTestId('settings-subtitles'));
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  DIALOG,
);
