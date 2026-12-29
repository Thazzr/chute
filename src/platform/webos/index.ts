import { readChromeMajor } from '../shared/deviceBasics';
import { mapKey } from '../shared/keys';
import { probeDecodingInfo, probeDisplay, probeMedia } from '../shared/mediaProbe';
import { openLocalSecretStore } from '../shared/secretStore';
import { localKeyValueStore } from '../shared/storage';
import type { Platform } from '../types';
import {
  canOmitTrueHd,
  drawsGlass,
  nativeDolbyVisionHls,
  readDeviceInfo,
  readHdrConfig,
  readModelName,
  readPanelSize,
  readPlatformVersion,
  readSystemVersion,
} from './device';
import { readNetworkTransport } from './network';
import { onRelaunch, readLaunchParams } from './launchParams';
import { openYouTubeVideo } from './youtube';
import { serviceFetch, servicePing } from './serviceFetch';

export const webosPlatform: Platform = {
  id: 'webos',
  siloPlatformId: 'webos',
  isTv: true,
  manufacturer: 'LG',
  deviceLabel: (modelName) => {
    const model = modelName?.trim();
    return model ? `LG webOS TV ${model}` : 'LG webOS TV';
  },
  readDeviceInfo,
  readHdrConfig,
  readChromeMajor,
  readModelName,
  readPlatformVersion,
  readSystemVersion,
  readPanelSize,
  nativeDolbyVisionHls,
  nativeAudioSelection: true,
  canOmitTrueHd,
  drawsGlass,
  readNetworkTransport,
  readLaunchParams,
  onRelaunch,
  mapKey,
  // LG's Back-button guide: after the app's own exit popup, the app closes itself.
  exitApp: () => window.close(),
  openYouTubeVideo,
  storage: localKeyValueStore,
  openSecretStore: openLocalSecretStore,
  proxyFetch: serviceFetch,
  proxyPing: servicePing,
  probeMedia,
  probeDisplay,
  probeDecodingInfo,
};
