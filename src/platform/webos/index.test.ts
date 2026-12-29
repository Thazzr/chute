import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake, installFakeBridge } from '../../test/fakeBridge';
import { webosPlatform } from '.';
import { SERVICE_ID } from './serviceFetch';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.webOSSystem;
  delete window.PalmSystem;
  window.history.replaceState(null, '', '/');
});

describe('webosPlatform', () => {
  it('delegates the device reads to Luna', async () => {
    installFakeBridge();
    fake.responders.set('luna://com.webos.service.tv.systemproperty/getSystemInfo', () =>
      JSON.stringify({ returnValue: true, modelName: 'OLED65C1' }),
    );
    fake.responders.set('luna://com.webos.service.config/getConfigs', () =>
      JSON.stringify({ returnValue: true, configs: { 'tv.model.supportHDR': true } }),
    );
    const info = await webosPlatform.readDeviceInfo();
    expect(info.platform).toBe('webos');
    expect(info.systemInfo).toMatchObject({ modelName: 'OLED65C1' });
    expect(await webosPlatform.readHdrConfig()).toMatchObject({ known: true, hdr: true });
    expect(fake.calls.map((c) => c.uri)).toContain('luna://com.webos.service.config/getConfigs');
  });

  it('reads the major version of the engine from the user agent', () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get');
    agent.mockReturnValue('Mozilla/5.0 (Web0S) Chrome/120.0.6099.5 Safari/537.36');
    expect(webosPlatform.readChromeMajor()).toBe(120);
    agent.mockReturnValue('Mozilla/5.0 Firefox/120.0');
    expect(webosPlatform.readChromeMajor()).toBeNull();
  });

  it('reads the panel size from the device info', () => {
    window.webOSSystem = { deviceInfo: '{"screenWidth":3840,"screenHeight":2160}' };
    expect(webosPlatform.readPanelSize()).toEqual({ width: 3840, height: 2160 });
  });

  it.each([
    ['{"modelName":"OLED65C1PUB"}', 'OLED65C1PUB'],
    ['{}', null],
  ] as const)('reads the model synchronously from launch device info %s', (deviceInfo, model) => {
    window.webOSSystem = { deviceInfo };
    expect(webosPlatform.readModelName?.()).toBe(model);
  });

  it.each([
    ['OLED65C1PUB', 'Chrome/79.0.3945.79', true],
    ['OLED65C2PUB', 'Chrome/79.0.3945.79', false],
    [undefined, 'Chrome/79.0.3945.79', false],
    ['OLED65C1PUB', 'Chrome/87.0.0.0', false],
    ['OLED65C1PUB', 'Firefox/132.0', false],
  ])('model %s with %s draws glass: %s', (modelName, agent, glass) => {
    window.webOSSystem = { deviceInfo: JSON.stringify({ modelName }) };
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent);
    expect(webosPlatform.drawsGlass()).toBe(glass);
  });

  it.each([
    ['OLED65C1PUB', 79, true],
    ['OLED55C1AUB', 79, true],
    ['OLED65C2PUB', 79, false],
    [undefined, 79, false],
    ['OLED65C1PUB', 87, false],
    ['OLED65C1PUB', 132, false],
  ])('model %s with Chromium %s plays native Dolby Vision HLS: %s', (modelName, major, plays) => {
    window.webOSSystem = { deviceInfo: JSON.stringify({ modelName }) };
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`Chrome/${major}.0.0.0`);
    expect(webosPlatform.nativeDolbyVisionHls()).toBe(plays);
  });

  it.each([
    ['OLED55C1PUB', 79, 'probably', '', true],
    ['OLED65C1PUB', 79, 'probably', '', true],
    ['OLED55C2PUB', 79, 'probably', '', false],
    ['OLED55G1PUA', 79, 'probably', '', false],
    [undefined, 79, 'probably', '', false],
    ['OLED55C1PUB', 87, 'probably', '', false],
    ['OLED55C1PUB', 79, 'maybe', '', false],
    ['OLED55C1PUB', 79, 'unknown', '', false],
    ['OLED55C1PUB', 79, '', '', false],
    ['OLED55C1PUB', 79, 'probably', 'maybe', false],
    ['OLED55C1PUB', 79, 'probably', 'probably', false],
    ['OLED55C1PUB', 79, 'probably', 'unknown', false],
  ] as const)(
    '%s on Chromium %s with AC-3 "%s" and TrueHD "%s" can omit TrueHD: %s',
    (modelName, major, ac3, truehd, omits) => {
      window.webOSSystem = { deviceInfo: JSON.stringify({ modelName }) };
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`Chrome/${major}.0.0.0`);
      const ac3Mime = 'audio/mp4; codecs="ac-3"';
      const truehdMime = 'audio/mp4; codecs="mlpa"';
      const canPlayType = vi.fn((mime: string) => (mime === ac3Mime ? ac3 : truehd));
      expect(webosPlatform.canOmitTrueHd({ canPlayType })).toBe(omits);
      if (omits) expect([...canPlayType.mock.calls].sort()).toEqual([[ac3Mime], [truehdMime]]);
    },
  );

  it('sends proxyFetch and proxyPing to the JS service through Luna', async () => {
    installFakeBridge();
    fake.responders.set(`luna://${SERVICE_ID}/fetch`, () =>
      JSON.stringify({ returnValue: true, status: 200, statusText: 'OK', headers: {}, body: '' }),
    );
    fake.responders.set(`luna://${SERVICE_ID}/ping`, () =>
      JSON.stringify({ returnValue: true, node: 'v16', sender: 'app' }),
    );
    const response = await webosPlatform.proxyFetch?.({
      url: 'https://silo.example.test/api/v2/x',
    });
    expect(response?.status).toBe(200);
    expect((await webosPlatform.proxyPing?.())?.node).toBe('v16');
    expect(fake.calls.map((c) => c.uri)).toEqual([
      `luna://${SERVICE_ID}/fetch`,
      `luna://${SERVICE_ID}/ping`,
    ]);
  });

  it('reads the launch parameters from webOS and the query string', () => {
    window.webOSSystem = { launchParams: '{"server":"https://one.example.test","keep":true}' };
    window.history.replaceState(null, '', '/?server=https://two.example.test');
    expect(webosPlatform.readLaunchParams()).toEqual({
      server: 'https://two.example.test',
      keep: true,
    });
  });

  it('names itself for Silo as an LG webOS TV, with the model when known', () => {
    expect(webosPlatform.siloPlatformId).toBe('webos');
    expect(webosPlatform.isTv).toBe(true);
    expect(webosPlatform.nativeAudioSelection).toBe(true);
    expect(webosPlatform.manufacturer).toBe('LG');
    expect(webosPlatform.deviceLabel()).toBe('LG webOS TV');
    expect(webosPlatform.deviceLabel('  ')).toBe('LG webOS TV');
    expect(webosPlatform.deviceLabel('OLED55C1')).toBe('LG webOS TV OLED55C1');
  });

  it('exitApp closes the window', () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    webosPlatform.exitApp();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('maps the webOS Back key (461)', () => {
    expect(webosPlatform.mapKey(new KeyboardEvent('keydown', { keyCode: 461 }))).toBe('back');
  });
});

describe('webosPlatform.onRelaunch', () => {
  it('passes the parameters of the relaunch event to the handler', () => {
    const handler = vi.fn();
    const off = webosPlatform.onRelaunch(handler);
    document.dispatchEvent(
      new CustomEvent('webOSRelaunch', { detail: { server: 'https://silo.example.test' } }),
    );
    expect(handler).toHaveBeenCalledWith({ server: 'https://silo.example.test' });
    off();
  });

  it('falls back to the refreshed system launch parameters when the event has no detail', () => {
    const handler = vi.fn();
    const off = webosPlatform.onRelaunch(handler);
    window.webOSSystem = { launchParams: '{"probe":"1"}' };
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(handler).toHaveBeenCalledWith({ probe: '1' });
    off();
  });

  it('gives an empty object for unusable parameters', () => {
    const handler = vi.fn();
    const off = webosPlatform.onRelaunch(handler);
    window.webOSSystem = { launchParams: 'garbage{' };
    document.dispatchEvent(new Event('webOSRelaunch'));
    expect(handler).toHaveBeenCalledWith({});
    off();
  });

  it('stops calling the handler after unsubscribing', () => {
    const handler = vi.fn();
    const off = webosPlatform.onRelaunch(handler);
    off();
    document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { a: 1 } }));
    expect(handler).not.toHaveBeenCalled();
  });
});
