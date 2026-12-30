import Hls from 'hls.js';
import { getPlatform } from '../platform';
import type { ProfileProbe } from './deviceProfile';
import { supportsAudioSelection } from './engine/HtmlVideoEngine';

/** Runs the capability probes the device profile is built from. */
export async function collectProfileProbe(): Promise<ProfileProbe> {
  const platform = getPlatform();
  // Side by side: the start of a playback waits for the slowest answer, not for their sum.
  const [hdr, system] = await Promise.all([platform.readHdrConfig(), platform.readSystemVersion()]);
  return {
    media: platform.probeMedia(),
    display: platform.probeDisplay(),
    panel: platform.readPanelSize(),
    hdr,
    siloPlatform: platform.siloPlatformId,
    isTv: platform.isTv,
    manufacturer: platform.manufacturer,
    appVersion: __APP_VERSION__,
    osVersion: system?.sdkVersion ?? null,
    nativeDolbyVisionHls: platform.nativeDolbyVisionHls(),
    hlsJs: Hls.isSupported(),
    nativeAudioSelection: platform.nativeAudioSelection && supportsAudioSelection(),
  };
}
