import { afterEach, describe, expect, it, vi } from 'vitest';
import { chromeMajorFromUserAgent } from '../shared/deviceBasics';
import {
  readDeviceInfo,
  readHdrConfig,
  readPanelSize,
  readPlatformVersion,
  readSystemVersion,
} from './device';
import { fake, installFakeBridge } from '../../test/fakeBridge';

const SYSTEM_INFO = 'luna://com.webos.service.tv.systemproperty/getSystemInfo';
const CONFIGS = 'luna://com.webos.service.config/getConfigs';
const WEBOS_UA =
  'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager';

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.webOSSystem;
  delete window.PalmSystem;
});

describe('chromeMajorFromUserAgent', () => {
  it('reads Chrome/79 from a webOS 6 user agent', () => {
    expect(chromeMajorFromUserAgent(WEBOS_UA)).toBe(79);
  });

  it('reads a desktop user agent', () => {
    expect(
      chromeMajorFromUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36'),
    ).toBe(131);
  });

  it('returns null without Chrome', () => {
    expect(chromeMajorFromUserAgent('Mozilla/5.0 Firefox/120.0')).toBeNull();
  });
});

describe('readDeviceInfo', () => {
  it('collects deviceInfo and both Luna calls on webOS', async () => {
    installFakeBridge();
    vi.stubGlobal('navigator', { userAgent: WEBOS_UA });
    window.webOSSystem = { deviceInfo: '{"modelName":"OLED","platformVersion":"6.0.0"}' };
    fake.responders.set(SYSTEM_INFO, () =>
      JSON.stringify({ returnValue: true, modelName: 'OLED65C1', UHD: 'true' }),
    );
    fake.responders.set(CONFIGS, () =>
      JSON.stringify({ returnValue: true, configs: { 'tv.model.edidType': 'x' } }),
    );
    const info = await readDeviceInfo();
    expect(info.platform).toBe('webos');
    expect(info.chromeMajor).toBe(79);
    expect(info.platformVersion).toBe('6.0.0');
    expect(info.deviceInfo).toEqual({ modelName: 'OLED', platformVersion: '6.0.0' });
    expect(info.systemInfo).toMatchObject({ modelName: 'OLED65C1' });
    expect(info.configs).toEqual({ returnValue: true, configs: { 'tv.model.edidType': 'x' } });
    expect(fake.calls).toEqual([
      {
        uri: SYSTEM_INFO,
        params: { keys: ['modelName', 'firmwareVersion', 'UHD', 'sdkVersion'] },
      },
      {
        uri: CONFIGS,
        params: { configNames: ['tv.model.*', 'tv.config.*', 'tv.hw.*', 'tv.conti.*'] },
      },
    ]);
  });

  it('keeps the other part when one Luna call fails', async () => {
    installFakeBridge();
    vi.stubGlobal('navigator', { userAgent: WEBOS_UA });
    fake.responders.set(SYSTEM_INFO, () =>
      JSON.stringify({ returnValue: false, errorText: 'service unavailable' }),
    );
    fake.responders.set(CONFIGS, () => JSON.stringify({ returnValue: true, configs: {} }));
    const info = await readDeviceInfo();
    expect(info.systemInfo).toEqual({ error: 'service unavailable' });
    expect(info.configs).toEqual({ returnValue: true, configs: {} });
  });

  it('tolerates a garbage deviceInfo string and falls back to the user agent version', async () => {
    installFakeBridge();
    vi.stubGlobal('navigator', { userAgent: WEBOS_UA });
    window.webOSSystem = { deviceInfo: 'garbage{' };
    fake.responders.set(SYSTEM_INFO, () => JSON.stringify({ returnValue: true }));
    fake.responders.set(CONFIGS, () => JSON.stringify({ returnValue: true }));
    const info = await readDeviceInfo();
    expect(info.deviceInfo).toBeNull();
    expect(info.platformVersion).toBe('79');
  });
});

describe('readPlatformVersion', () => {
  it('reads the launch-time platform version', () => {
    window.webOSSystem = { deviceInfo: '{"platformVersion":"24.0.0"}' };
    expect(readPlatformVersion()).toBe('24.0.0');
  });

  it('is null without a reported version', () => {
    expect(readPlatformVersion()).toBeNull();
  });
});

describe('readSystemVersion', () => {
  function answer(body: unknown) {
    installFakeBridge();
    fake.responders.set(SYSTEM_INFO, () => JSON.stringify(body));
  }

  it('asks once, for the version of the system and that of the firmware alone', async () => {
    answer({ returnValue: true, sdkVersion: '11.2.0', firmwareVersion: '43.22.79' });
    expect(await readSystemVersion()).toEqual({
      sdkVersion: '11.2.0',
      firmwareVersion: '43.22.79',
    });
    expect(fake.calls).toEqual([
      { uri: SYSTEM_INFO, params: { keys: ['sdkVersion', 'firmwareVersion'] } },
    ]);
  });

  it('does without the firmware', async () => {
    answer({ returnValue: true, sdkVersion: '11.2.0' });
    expect(await readSystemVersion()).toEqual({ sdkVersion: '11.2.0', firmwareVersion: null });
  });

  it.each([
    ['the call is refused', { returnValue: false, errorCode: -6 }],
    ['only the firmware is told', { returnValue: true, firmwareVersion: '43.22.79' }],
    ['the version is no string', { returnValue: true, sdkVersion: 11 }],
  ])('is null when %s', async (_, body) => {
    answer(body);
    expect(await readSystemVersion()).toBeNull();
  });
});

describe('readHdrConfig', () => {
  const NONE = { known: false, hdr: false, dolbyVision: false, atmos: false };
  const HDR = 'tv.model.supportHDR';
  const DV = 'tv.model.supportDolbyVisionHDR';
  const DV_CONTENTS = 'tv.config.supportDolbyHDRContents';
  const ATMOS = 'tv.config.supportDolbyTVATMOS';
  const REFUSED = JSON.stringify({
    returnValue: false,
    errorCode: -6,
    errorText: 'Access denied error',
  });

  /** Answers each single-key call from `answers`; a key missing there is refused. */
  function answerKeys(answers: Record<string, unknown>) {
    installFakeBridge();
    fake.responders.set(CONFIGS, (params) => {
      const key = (params as { configNames: string[] }).configNames[0] ?? '';
      return key in answers
        ? JSON.stringify({ returnValue: true, configs: { [key]: answers[key] } })
        : REFUSED;
    });
  }

  it('makes one call per named key and never a wildcard', async () => {
    answerKeys({ [HDR]: true, [DV]: false, [DV_CONTENTS]: false, [ATMOS]: true });
    const config = await readHdrConfig();
    expect(fake.calls).toHaveLength(4);
    expect(fake.calls.every((c) => c.uri === CONFIGS)).toBe(true);
    expect(fake.calls.map((c) => c.params)).toEqual([
      { configNames: [HDR] },
      { configNames: [DV] },
      { configNames: [DV_CONTENTS] },
      { configNames: [ATMOS] },
    ]);
    expect(JSON.stringify(fake.calls.map((c) => c.params))).not.toContain('*');
    expect(config).toEqual({ known: true, hdr: true, dolbyVision: false, atmos: true });
  });

  it('reads the new firmware case: DolbyVisionHDR refused, the other keys true', async () => {
    answerKeys({ [HDR]: true, [DV_CONTENTS]: true, [ATMOS]: true });
    expect(await readHdrConfig()).toEqual({
      known: true,
      hdr: true,
      dolbyVision: true,
      atmos: true,
    });
  });

  it('counts Dolby Vision from supportDolbyVisionHDR alone', async () => {
    answerKeys({ [HDR]: true, [DV]: true, [DV_CONTENTS]: false });
    expect((await readHdrConfig()).dolbyVision).toBe(true);
  });

  it('counts Dolby Vision from supportDolbyHDRContents alone', async () => {
    answerKeys({ [HDR]: true, [DV]: false, [DV_CONTENTS]: true });
    expect((await readHdrConfig()).dolbyVision).toBe(true);
  });

  it.each([
    ['refused', { [DV]: true }],
    // JSON omits supportHDR from a successful reply; only the contents key confirms Dolby Vision.
    ['missing', { [HDR]: undefined, [DV_CONTENTS]: true }],
    ['null', { [HDR]: null, [DV]: true }],
    ['unrecognized', { [HDR]: 'unknown', [DV]: true }],
    ['2', { [HDR]: 2, [DV]: true }],
  ])('is unknown when supportHDR is %s, but still reads the other keys', async (_, answer) => {
    answerKeys({ ...answer, [ATMOS]: true });
    const config = await readHdrConfig();
    expect(fake.calls).toHaveLength(4);
    expect(config).toEqual({
      known: false,
      hdr: false,
      dolbyVision: true,
      atmos: true,
    });
  });

  it.each([false, 0, 'false'])('treats supportHDR %j as a known negative', async (value) => {
    answerKeys({ [HDR]: value });
    expect(await readHdrConfig()).toEqual({ ...NONE, known: true });
  });

  it.each(['true', 1])('takes supportHDR %j as true and a missing key as false', async (value) => {
    installFakeBridge();
    fake.responders.set(CONFIGS, (params) =>
      (params as { configNames: string[] }).configNames[0] === HDR
        ? JSON.stringify({ returnValue: true, configs: { [HDR]: value } })
        : JSON.stringify({ returnValue: true, configs: {} }),
    );
    expect(await readHdrConfig()).toEqual({
      known: true,
      hdr: true,
      dolbyVision: false,
      atmos: false,
    });
  });

  it('yields all false when every call fails', async () => {
    installFakeBridge();
    fake.responders.set(CONFIGS, () => REFUSED);
    expect(await readHdrConfig()).toEqual(NONE);
  });

  it('yields all false without a Luna bridge', async () => {
    expect(await readHdrConfig()).toEqual(NONE);
  });
});

describe('readPanelSize', () => {
  it('reads the panel from the launch-time device info', () => {
    window.webOSSystem = { deviceInfo: '{"screenWidth":3840,"screenHeight":2160}' };
    expect(readPanelSize()).toEqual({ width: 3840, height: 2160 });
  });

  it.each([
    ['no device info', undefined],
    ['unparsable device info', 'not json'],
    ['a JSON array', '[3840,2160]'],
    ['no size', '{"modelName":"OLED"}'],
    ['no height', '{"screenWidth":3840}'],
    ['a zero width', '{"screenWidth":0,"screenHeight":2160}'],
    ['a negative height', '{"screenWidth":3840,"screenHeight":-1}'],
    ['a string width', '{"screenWidth":"3840","screenHeight":2160}'],
    ['a string height', '{"screenWidth":3840,"screenHeight":"2160"}'],
  ])('is null for %s', (_name, deviceInfo) => {
    if (deviceInfo !== undefined) window.webOSSystem = { deviceInfo };
    expect(readPanelSize()).toBeNull();
  });
});
