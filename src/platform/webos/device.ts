import {
  chromeMajorFromUserAgent,
  drawsGlass as engineDrawsGlass,
  readBasicDeviceInfo,
  readChromeMajor,
} from '../shared/deviceBasics';
import { CANDIDATES, type ProbeEnv } from '../shared/mediaProbe';
import type { DeviceInfo, HdrConfig, Part, SystemVersion } from '../types';
import { lunaCall } from './luna';

function parseDeviceInfo(): Record<string, unknown> | null {
  const raw = window.webOSSystem?.deviceInfo ?? window.PalmSystem?.deviceInfo;
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const SYSTEM_INFO = 'luna://com.webos.service.tv.systemproperty/getSystemInfo';

async function part(
  call: Promise<Record<string, unknown>>,
): Promise<Part<Record<string, unknown>>> {
  try {
    return await call;
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export async function readDeviceInfo(): Promise<DeviceInfo> {
  const base = readBasicDeviceInfo();
  const deviceInfo = parseDeviceInfo();
  const reported = deviceInfo?.platformVersion;
  const chromeMajor = chromeMajorFromUserAgent(base.userAgent);
  const [systemInfo, configs] = await Promise.all([
    part(
      lunaCall(SYSTEM_INFO, {
        keys: ['modelName', 'firmwareVersion', 'UHD', 'sdkVersion'],
      }),
    ),
    part(
      lunaCall('luna://com.webos.service.config/getConfigs', {
        configNames: ['tv.model.*', 'tv.config.*', 'tv.hw.*', 'tv.conti.*'],
      }),
    ),
  ]);
  return {
    platform: 'webos',
    ...base,
    chromeMajor,
    deviceInfo,
    platformVersion:
      typeof reported === 'string' ? reported : chromeMajor === null ? null : String(chromeMajor),
    systemInfo,
    configs,
  };
}

const KEY_HDR = 'tv.model.supportHDR';
const KEY_DOLBY_VISION = 'tv.model.supportDolbyVisionHDR';
const KEY_DOLBY_HDR_CONTENTS = 'tv.config.supportDolbyHDRContents';
const KEY_ATMOS = 'tv.config.supportDolbyTVATMOS';

/** A successful call can still omit the flag or return an unrecognized value. */
async function readConfigKey(key: string): Promise<boolean | null> {
  try {
    const answer = await lunaCall<{ configs?: Record<string, unknown> }>(
      'luna://com.webos.service.config/getConfigs',
      { configNames: [key] },
    );
    const value = answer.configs?.[key];
    if (value === true || value === 'true' || value === 1) return true;
    if (value === false || value === 'false' || value === 0) return false;
    return null;
  } catch {
    return null;
  }
}

/**
 * Reads the HDR and Atmos flags the device profile needs. Only these named keys are queried: the
 * wildcard dump of getConfigs also contains the TV's serial number. Each key is its own call
 * because newer firmware refuses a whole call as soon as one of its keys is restricted (measured
 * 2026-11-17: tv.model.supportDolbyVisionHDR answers "Access denied", -6). Dolby Vision counts
 * when either of its two keys says so. An unreadable supportHDR leaves the display query in charge.
 */
export async function readHdrConfig(): Promise<HdrConfig> {
  const [hdr, dolbyVision, dolbyHdrContents, atmos] = await Promise.all([
    readConfigKey(KEY_HDR),
    readConfigKey(KEY_DOLBY_VISION),
    readConfigKey(KEY_DOLBY_HDR_CONTENTS),
    readConfigKey(KEY_ATMOS),
  ]);
  return {
    known: hdr !== null,
    hdr: hdr === true,
    dolbyVision: dolbyVision === true || dolbyHdrContents === true,
    atmos: atmos === true,
  };
}

/**
 * The physical panel size in device pixels from the launch-time device info, or null when it is
 * missing or not a pair of positive numbers. The window's CSS size times devicePixelRatio is not
 * reliable for this: firmware 43 reports a ratio of 1 on a 4K panel.
 */
export function readPanelSize(): { width: number; height: number } | null {
  const info = parseDeviceInfo();
  const width = info?.screenWidth;
  const height = info?.screenHeight;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  return width > 0 && height > 0 ? { width, height } : null;
}

export function readModelName(): string | null {
  const model = parseDeviceInfo()?.modelName;
  return typeof model === 'string' ? model : null;
}

function isC1WithChromium79(): boolean {
  // Measured on the 55-inch C1. We assume the same chipset behavior for other C1 sizes.
  return readChromeMajor() === 79 && /^OLED\d\dC1/.test(readModelName() ?? '');
}

/** The C1 sustained 54 fps as the bar slid over glass, versus 58 with the gradient (#46). */
export function drawsGlass(): boolean {
  return engineDrawsGlass() || isC1WithChromium79();
}

/**
 * Direct MKV fell back to HDR10 on the LG C1 (webOS 6.5.3). On the newer test TV (Chromium 132),
 * both direct MKV and hls.js played Dolby Vision (upstream #60).
 */
export function nativeDolbyVisionHls(): boolean {
  return isC1WithChromium79();
}

const AC3_MIME = CANDIDATES.find(({ id }) => id === 'ac3')?.mime;
const TRUEHD_MIME = CANDIDATES.find(({ id }) => id === 'truehd')?.mime;

export function canOmitTrueHd(env: ProbeEnv): boolean {
  if (!isC1WithChromium79() || !AC3_MIME || !TRUEHD_MIME) return false;
  // Only a literal empty reply rules out TrueHD. The general probe also maps unknown replies to ''.
  return env.canPlayType(AC3_MIME) === 'probably' && env.canPlayType(TRUEHD_MIME) === '';
}

/** The webOS platform version from the launch-time device info, when present. */
export function readPlatformVersion(): string | null {
  const reported = parseDeviceInfo()?.platformVersion;
  return typeof reported === 'string' ? reported : null;
}

/** The system's version and the firmware's; nothing else is asked for. */
export async function readSystemVersion(): Promise<SystemVersion | null> {
  try {
    const { sdkVersion, firmwareVersion } = await lunaCall<Record<string, unknown>>(SYSTEM_INFO, {
      keys: ['sdkVersion', 'firmwareVersion'],
    });
    if (typeof sdkVersion !== 'string' || !sdkVersion) return null;
    return {
      sdkVersion,
      firmwareVersion: typeof firmwareVersion === 'string' ? firmwareVersion : null,
    };
  } catch {
    return null;
  }
}
