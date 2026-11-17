import { chromeMajorFromUserAgent, readBasicDeviceInfo } from '../shared/deviceBasics';
import type { DeviceInfo, HdrConfig, Part } from '../types';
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
      lunaCall('luna://com.webos.service.tv.systemproperty/getSystemInfo', {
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

function flag(value: unknown): boolean {
  return value === true || value === 'true' || value === 1;
}

/** One named config key, or null when the call was refused, failed or timed out. */
async function readConfigKey(key: string): Promise<Record<string, unknown> | null> {
  try {
    const answer = await lunaCall<{ configs?: Record<string, unknown> }>(
      'luna://com.webos.service.config/getConfigs',
      { configNames: [key] },
    );
    const configs = answer.configs;
    return configs && typeof configs === 'object' ? configs : null;
  } catch {
    return null;
  }
}

/**
 * Reads the HDR and Atmos flags the device profile needs. Only these named keys are queried: the
 * wildcard dump of getConfigs also contains the TV's serial number. Each key is its own call
 * because newer firmware refuses a whole call as soon as one of its keys is restricted (measured
 * 2026-11-17: tv.model.supportDolbyVisionHDR answers "Access denied", -6). A refused, failed or
 * timed-out key reads as false and does not affect the others. Dolby Vision counts when either
 * of its two keys says so. `known` rests on the supportHDR call: the display evidence needs it.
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
    hdr: flag(hdr?.[KEY_HDR]),
    dolbyVision:
      flag(dolbyVision?.[KEY_DOLBY_VISION]) || flag(dolbyHdrContents?.[KEY_DOLBY_HDR_CONTENTS]),
    atmos: flag(atmos?.[KEY_ATMOS]),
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

/** The webOS platform version from the launch-time device info, when present. */
export function readPlatformVersion(): string | null {
  const reported = parseDeviceInfo()?.platformVersion;
  return typeof reported === 'string' ? reported : null;
}
