import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { useT } from '../../i18n';
import { setProfileLanguage } from '../../i18n/appLanguage';
import { getPlatform } from '../../platform';
import { BASE_URL, account } from '../../test/apiFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { ProfileLanguage } from './ProfileLanguage';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const MEMORY = 'chute.language.profiles';
const KEY = 'ui.app_language';

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  act(() => setProfileLanguage(null));
  vi.restoreAllMocks();
  window.localStorage.clear();
});

function tvLanguage(language: string) {
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(language);
}

const text = () => screen.getByTestId('text').textContent;
const memory = () => JSON.parse(window.localStorage.getItem(MEMORY) ?? '{}') as unknown;

function signedIn(profileId = 'p1'): Session {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId,
  });
  return session;
}

/** A screen of an open profile (it mounts `ProfileLanguage`) that can be left with a button. */
function Harness() {
  const t = useT();
  const [open, setOpen] = useState(true);
  return (
    <>
      {open ? <ProfileLanguage /> : null}
      <p data-testid="text">{t('settings.title')}</p>
      <button onClick={() => setOpen(false)}>leave</button>
    </>
  );
}

function open(options: { profileId?: string } = {}) {
  return renderWithSilo(<Harness />, {
    lang: undefined,
    session: signedIn(options.profileId),
    cardPrefs: false,
  });
}

describe('ProfileLanguage', () => {
  it.each([
    ['de', 'en-US', 'Einstellungen'],
    ['de-AT', 'en-US', 'Einstellungen'],
    ['en', 'de-DE', 'Settings'],
    ['en-GB', 'de-DE', 'Settings'],
    ['fr', 'de-DE', 'Settings'],
    ['zh-Hans', 'de-DE', 'Settings'],
    [null, 'de-DE', 'Einstellungen'],
    [null, 'en-US', 'Settings'],
  ])('shows the app for a profile language %j on a TV in %s as %s', async (tag, tv, shown) => {
    tvLanguage(tv);
    serveSettings(server, { values: { [KEY]: tag } });
    open();
    await waitFor(() => expect(text()).toBe(shown));
  });

  it('follows the TV when the server does not know the key, and forgets a language kept for the profile', async () => {
    tvLanguage('de-DE');
    window.localStorage.setItem(MEMORY, JSON.stringify({ p1: 'en', p2: 'en' }));
    serveSettings(server, { manifestRevision: 27, values: { [KEY]: 'en' } });
    open();
    await waitFor(() => expect(memory()).toEqual({ p2: 'en' }));
    expect(text()).toBe('Einstellungen');
  });

  it('switches at once when the effective value changes', async () => {
    tvLanguage('de-DE');
    serveSettings(server, { values: { [KEY]: 'en' } });
    const { queryClient } = open();
    await waitFor(() => expect(text()).toBe('Settings'));
    const change = (value: string | null) =>
      act(() => {
        queryClient.setQueriesData<Record<string, unknown>>(
          { queryKey: ['settings', 'effective', BASE_URL, 'p1'] },
          (old) => ({ ...old, [KEY]: value }),
        );
      });
    change(null);
    await waitFor(() => expect(text()).toBe('Einstellungen'));
    change('en');
    await waitFor(() => expect(text()).toBe('Settings'));
    change('de');
    await waitFor(() => expect(text()).toBe('Einstellungen'));
  });

  it("returns to the TV's language when the screen of the profile goes", async () => {
    tvLanguage('de-DE');
    serveSettings(server, { values: { [KEY]: 'en' } });
    open();
    await waitFor(() => expect(text()).toBe('Settings'));
    fireEvent.click(screen.getByRole('button', { name: 'leave' }));
    expect(text()).toBe('Einstellungen');
  });

  describe('before the settings have answered', () => {
    async function gated(tv: string, record: Record<string, string>, values: unknown) {
      tvLanguage(tv);
      window.localStorage.setItem(MEMORY, JSON.stringify(record));
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const calls = serveSettings(server, { gate, values: { [KEY]: values } });
      open();
      await waitFor(() => expect(calls.capabilities).toHaveLength(1));
      return release;
    }

    it("shows the language last applied for this profile, not the TV's", async () => {
      const release = await gated('de-DE', { p1: 'en' }, 'en');
      expect(text()).toBe('Settings');
      release();
      await waitFor(() => expect(screen.getByTestId('text')).toBeInTheDocument());
      expect(text()).toBe('Settings');
    });

    it("shows the TV's language without an entry for the profile, whatever another profile has", async () => {
      const release = await gated('de-DE', { p2: 'en' }, 'en');
      expect(text()).toBe('Einstellungen');
      release();
      await waitFor(() => expect(text()).toBe('Settings'));
    });

    it('keeps the record untouched until the answer, then writes the new language once', async () => {
      const release = await gated('de-DE', { p1: 'de' }, 'en');
      const set = vi.spyOn(getPlatform().storage, 'set');
      expect(memory()).toEqual({ p1: 'de' });
      expect(set).not.toHaveBeenCalled();
      release();
      await waitFor(() => expect(memory()).toEqual({ p1: 'en' }));
      expect(set).toHaveBeenCalledTimes(1);
    });
  });

  describe('after a read that failed', () => {
    it.each([
      ['the values', { effective: 'fail' as const }],
      ['the capabilities', { capabilities: 'fail' as const }],
    ])(
      'keeps the language remembered for the profile and the record when %s fail',
      async (_, fail) => {
        tvLanguage('de-DE');
        window.localStorage.setItem(MEMORY, JSON.stringify({ p1: 'en', p2: 'de' }));
        const calls = serveSettings(server, fail);
        open();
        await waitFor(() => expect(calls.capabilities).toHaveLength(1));
        if ('effective' in fail) await waitFor(() => expect(calls.effective).toHaveLength(1));
        await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
        expect(text()).toBe('Settings');
        expect(memory()).toEqual({ p1: 'en', p2: 'de' });
      },
    );

    it("shows the TV's language and writes nothing without an entry", async () => {
      tvLanguage('de-DE');
      const calls = serveSettings(server, { effective: 'fail' });
      const set = vi.spyOn(getPlatform().storage, 'set');
      open();
      await waitFor(() => expect(calls.effective).toHaveLength(1));
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(text()).toBe('Einstellungen');
      expect(set).not.toHaveBeenCalled();
    });

    it('applies the rule and writes the record once a later read answers', async () => {
      tvLanguage('de-DE');
      window.localStorage.setItem(MEMORY, JSON.stringify({ p1: 'en' }));
      const failing = serveSettings(server, { effective: 'fail' });
      const { queryClient } = open();
      await waitFor(() => expect(failing.effective).toHaveLength(1));
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
      expect(text()).toBe('Settings');
      serveSettings(server, { values: { [KEY]: 'de' } });
      await act(() => queryClient.invalidateQueries({ queryKey: ['settings', 'effective'] }));
      await waitFor(() => expect(text()).toBe('Einstellungen'));
      await waitFor(() => expect(memory()).toEqual({ p1: 'de' }));
    });
  });

  it('does not write the record again when the answer is the language it holds', async () => {
    tvLanguage('en-US');
    window.localStorage.setItem(MEMORY, JSON.stringify({ p1: 'de' }));
    serveSettings(server, { values: { [KEY]: 'de' } });
    const set = vi.spyOn(getPlatform().storage, 'set');
    open();
    await waitFor(() => expect(text()).toBe('Einstellungen'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(set).not.toHaveBeenCalled();
  });

  it('rewrites the record when the effective value changes while mounted, and removes the entry for Match device', async () => {
    tvLanguage('en-US');
    serveSettings(server, { values: { [KEY]: 'de' } });
    const { queryClient } = open();
    await waitFor(() => expect(memory()).toEqual({ p1: 'de' }));
    const change = (value: string | null) =>
      act(() => {
        queryClient.setQueriesData<Record<string, unknown>>(
          { queryKey: ['settings', 'effective', BASE_URL, 'p1'] },
          (old) => ({ ...old, [KEY]: value }),
        );
      });
    change('en');
    await waitFor(() => expect(memory()).toEqual({ p1: 'en' }));
    change(null);
    await waitFor(() => expect(memory()).toEqual({}));
  });

  it('removes the entry of a profile that follows the TV, and leaves the others', async () => {
    tvLanguage('en-US');
    window.localStorage.setItem(MEMORY, JSON.stringify({ p1: 'de', p2: 'en' }));
    serveSettings(server, { values: { [KEY]: null } });
    open();
    await waitFor(() => expect(memory()).toEqual({ p2: 'en' }));
  });

  it('keeps the language the app shows, English for a language it lacks', async () => {
    tvLanguage('de-DE');
    serveSettings(server, { values: { [KEY]: 'fr' } });
    open();
    await waitFor(() => expect(memory()).toEqual({ p1: 'en' }));
    expect(text()).toBe('Settings');
  });

  it('survives a failing storage', async () => {
    tvLanguage('en-US');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    serveSettings(server, { values: { [KEY]: 'de' } });
    open();
    await waitFor(() => expect(text()).toBe('Einstellungen'));
  });
});
