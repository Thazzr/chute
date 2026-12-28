import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlatform, setPlatformForTests } from '..';
import { Navigator, useNavigator, type NavApi } from '../../app/nav';
import { I18nProvider } from '../../i18n';
import { installFakeTizen, TIZEN_USER_AGENT } from '../../test/fakeTizen';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setPlatformForTests(null);
  delete document.documentElement.dataset.launchParams;
});

function startOnTizen() {
  const fake = installFakeTizen();
  setPlatformForTests(null);
  return fake;
}

describe('the Tizen platform', () => {
  it('goes back with key 10009, and leaves through the exit popup and the TV’s own exit', async () => {
    const fake = startOnTizen();
    const nav: { current: NavApi<string> | null } = { current: null };
    function Screen({ name }: { name: string }) {
      const api = useNavigator<string>();
      return <button onClick={() => (nav.current = api)}>{name}</button>;
    }
    render(
      <I18nProvider lang="en">
        <Navigator initial="home" renderScreen={(name) => <Screen name={name} />} />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByText('home'));
    act(() => nav.current!.push('detail'));
    expect(screen.getByText('detail')).toBeInTheDocument();

    fireEvent.keyDown(window, { keyCode: 10009 });
    expect(screen.queryByText('detail')).not.toBeInTheDocument();
    expect(fake.exit).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { keyCode: 10009 });
    fireEvent.click(await screen.findByRole('button', { name: 'Exit' }));
    expect(fake.exit).toHaveBeenCalledTimes(1);
  });

  it('registers each media key once, also when one is refused, and maps play/pause', () => {
    const fake = startOnTizen();
    fake.registerKey.mockImplementationOnce(() => {
      throw new Error('InvalidValuesError');
    });
    getPlatform();
    getPlatform();
    const names = fake.registerKey.mock.calls.map(([name]) => String(name));
    expect(names).toEqual(expect.arrayContaining(['MediaPlayPause', 'MediaPlay', 'MediaStop']));
    expect(new Set(names).size).toBe(names.length);
    const press = (keyCode: number) =>
      getPlatform().mapKey(new KeyboardEvent('keydown', { keyCode }));
    expect(press(10252)).toBe('playPause');
    expect(press(37)).toBe('left');
  });

  it.each([
    [TIZEN_USER_AGENT, 108],
    ['Mozilla/5.0 (SMART-TV; LINUX; Tizen 9.0) Chrome/120.0.6099.5 TV Safari/537.36', 120],
    ['Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.0) Version/5.0 TV Safari/537.36', null],
  ])('reads the engine from %s', (userAgent, major) => {
    startOnTizen();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    expect(getPlatform().readChromeMajor()).toBe(major);
  });

  it('gives up on a panel query that never answers, so the probe still finishes', async () => {
    startOnTizen();
    vi.stubGlobal('tizen', { systeminfo: { getPropertyValue: () => undefined } });
    vi.useFakeTimers();
    try {
      const reading = getPlatform().readDeviceInfo();
      await vi.advanceTimersByTimeAsync(3000);
      expect((await reading).tizenFacts).toMatchObject({ 'systeminfo PANEL': 'Error: no answer' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes the launch parameters the package step wrote into the page', () => {
    startOnTizen();
    document.documentElement.dataset.launchParams = '{"probe":true}';
    expect(getPlatform().readLaunchParams()).toEqual({ probe: true });
  });
});
