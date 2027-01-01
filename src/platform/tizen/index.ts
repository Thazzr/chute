import { browserPlatform } from '../browser';
import { parseObject, queryParams } from '../shared/launchParams';
import type { Platform } from '../types';
import { readChromeMajor, readDeviceInfo } from './device';
import { mapKey, registerRemoteKeys } from './keys';

export const isTizen = (): boolean => window.tizen !== undefined;

/**
 * Samsung TVs, as far as the diagnostics probe and a walk with the remote need them. Everything not
 * named here is still the browser's answer (Phase 6 in docs/roadmap.md).
 */
export function startTizenPlatform(): Platform {
  registerRemoteKeys();
  return {
    ...browserPlatform,
    id: 'tizen',
    readDeviceInfo,
    readChromeMajor,
    // A TV launch carries no parameters; the package step writes them into the page.
    readLaunchParams: () => ({
      ...parseObject(document.documentElement.dataset.launchParams),
      ...queryParams(),
    }),
    mapKey,
    exitApp: () => window.tizen!.application!.getCurrentApplication().exit(),
  };
}
