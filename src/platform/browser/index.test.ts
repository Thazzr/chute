import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserPlatform } from '.';

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('browserPlatform', () => {
  it('names itself for Silo as a plain web client', () => {
    expect(browserPlatform.siloPlatformId).toBe('web');
    expect(browserPlatform.isTv).toBe(false);
    expect(browserPlatform.manufacturer).toBeNull();
    expect(browserPlatform.deviceLabel('OLED55C1')).toBe('Web browser');
  });

  it('reads its connection as other', async () => {
    expect(await browserPlatform.readNetworkTransport()).toBe('other');
  });

  it('has no proxy service', () => {
    expect(browserPlatform.id).toBe('browser');
    expect(browserPlatform.proxyFetch).toBeUndefined();
    expect(browserPlatform.proxyPing).toBeUndefined();
  });

  it('exitApp does nothing, in particular it does not close the window', () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    expect(() => browserPlatform.exitApp()).not.toThrow();
    expect(close).not.toHaveBeenCalled();
    close.mockRestore();
  });

  it('opens a YouTube video in a new tab without an opener', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await expect(browserPlatform.openYouTubeVideo('dQw4w9WgXcQ')).resolves.toBe('opened');
    expect(open).toHaveBeenCalledWith(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      '_blank',
      'noopener',
    );
    open.mockRestore();
  });

  it('never opens anything for an id that is not a plain video id', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    for (const bad of ['', 'short', 'abc def', 'x'.repeat(21), 'a&b=c-d-e']) {
      await expect(browserPlatform.openYouTubeVideo(bad)).resolves.toBe('unavailable');
    }
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('onRelaunch never calls the handler and returns a harmless unsubscribe', () => {
    const handler = vi.fn();
    const off = browserPlatform.onRelaunch(handler);
    document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { a: 1 } }));
    expect(handler).not.toHaveBeenCalled();
    expect(() => off()).not.toThrow();
  });

  it('reads launch parameters from the query string only', () => {
    window.history.replaceState(null, '', '/?probe=1&server=https%3A%2F%2Fsilo.example.test');
    expect(browserPlatform.readLaunchParams()).toEqual({
      probe: '1',
      server: 'https://silo.example.test',
    });
  });

  it('reports only the basics as device info, with no HDR knowledge', async () => {
    const info = await browserPlatform.readDeviceInfo();
    expect(info.platform).toBe('browser');
    expect(info.userAgent).toBe(navigator.userAgent);
    expect(info.screen).toEqual({
      width: screen.width,
      height: screen.height,
      colorDepth: screen.colorDepth,
    });
    expect(info.devicePixelRatio).toBe(window.devicePixelRatio);
    expect(info).not.toHaveProperty('systemInfo');
    expect(info).not.toHaveProperty('configs');
    expect(await browserPlatform.readHdrConfig()).toEqual({
      known: false,
      hdr: false,
      dolbyVision: false,
      atmos: false,
    });
    expect(browserPlatform.readPlatformVersion()).toBeNull();
    expect(await browserPlatform.readSystemVersion()).toBeNull();
    expect(browserPlatform.readPanelSize()).toBeNull();
  });

  it('reads the major version of the engine from the user agent', () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get');
    agent.mockReturnValue('Mozilla/5.0 (Web0S) Chrome/120.0.6099.5 Safari/537.36');
    expect(browserPlatform.readChromeMajor()).toBe(120);
    agent.mockReturnValue('Mozilla/5.0 Firefox/120.0');
    expect(browserPlatform.readChromeMajor()).toBeNull();
  });

  it('keeps glass and native playback off even on the engine and model of a C1', () => {
    window.webOSSystem = { deviceInfo: '{"modelName":"OLED65C1PUB"}' };
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome/79.0.3945.79');
    expect(browserPlatform.drawsGlass()).toBe(false);
    expect(browserPlatform.nativeDolbyVisionHls()).toBe(false);
    expect(browserPlatform.nativeAudioSelection).toBe(false);
    expect(
      browserPlatform.canOmitTrueHd({
        canPlayType: (mime) => (mime === 'audio/mp4; codecs="ac-3"' ? 'probably' : ''),
      }),
    ).toBe(false);
    delete window.webOSSystem;
  });

  it('maps Back from Escape, Backspace and 461', () => {
    for (const keyCode of [27, 8, 461]) {
      expect(browserPlatform.mapKey(new KeyboardEvent('keydown', { keyCode }))).toBe('back');
    }
  });
});
