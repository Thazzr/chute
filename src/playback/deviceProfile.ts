// The device profile for Silo playback protocol v3: what this TV can do, built only from what the
// probes found. Pure; collecting the probes is in probe.ts.
import type { components } from '../api/generated/schema';
import {
  DOLBY_VISION_PROFILES,
  type DisplayInfo,
  type HdrConfig,
  type ProbeRow,
} from '../platform';

type S = components['schemas'];
export type ClientCapabilities = S['ClientCodecCapabilitiesV3'];
export type PlaybackContext = S['ClientPlaybackContextV3'];
type Hdr = S['HDRCapabilitiesV3'];
type Delivery = S['DeliveryCapabilityV3'];

export interface ProfileProbe {
  media: ProbeRow[];
  display: DisplayInfo;
  hdr: HdrConfig;
  /** `Platform.readPanelSize()`: the physical panel in device pixels, null when unknown. */
  panel: { width: number; height: number } | null;
  /** `Platform.siloPlatformId`: what the server is told about this device. */
  siloPlatform: string;
  /** `Platform.isTv`: hardware decoding and native containers apply. */
  isTv: boolean;
  /** `Platform.manufacturer`. */
  manufacturer: string | null;
  appVersion: string;
  /** webOS platform version, e.g. "24.0.0"; used for diagnostics on the server only. */
  osVersion?: string | null;
  /** `Platform.nativeDolbyVisionHls()`. */
  nativeDolbyVisionHls?: boolean;
  /** HLS plays through hls.js over MSE unless a native playlist is negotiated. */
  hlsJs?: boolean;
  /** The TV exposes a native audio track list and a writable selection. */
  nativeAudioSelection?: boolean;
}

/**
 * The features the client sends on start and replan. `paused_timeout_v1` promises that the player
 * leaves a session the server ended for being paused too long with a notice of its own (the
 * server then names that end instead of the generic one) and starts no new attempt by itself.
 */
export const CLIENT_FEATURES = ['playback_plan_v3', 'paused_timeout_v1'];

function row(probe: ProfileProbe, id: string): ProbeRow | undefined {
  return probe.media.find((r) => r.id === id);
}

/** A codec counts when the engine answered "probably" or MSE accepts it; "maybe" alone is a guess. */
function accepted(r: ProbeRow): boolean {
  return r.canPlayType === 'probably' || r.mse === true;
}

function codecOk(probe: ProfileProbe, ...ids: string[]): boolean {
  return ids.some((id) => {
    const r = row(probe, id);
    return r !== undefined && accepted(r);
  });
}

/** A bare container type has no codec to be sure about, so "maybe" is a real answer there. */
function containerOk(probe: ProfileProbe, id: string): boolean {
  const r = row(probe, id);
  return r !== undefined && (r.canPlayType !== '' || r.mse === true);
}

function startsWith(probe: ProfileProbe, prefix: string): string[] {
  return probe.media.filter((r) => r.id.startsWith(prefix)).map((r) => r.id);
}

// H.264 level (x10) and HEVC general_level_idc of the probe rows that carry one.
const H264_LEVELS: Record<string, number> = {
  'h264-baseline-30': 30,
  'h264-main-31': 31,
  'h264-high-40': 40,
  'h264-high-51': 51,
  'h264-high-52': 52,
};
const HEVC_LEVELS: Record<string, number> = {
  'hevc-main-40': 120,
  'hevc-main-51': 153,
  'hevc-main10-51': 153,
  'hevc-main10-51-hev1': 153,
  'hevc-main10-52': 156,
  'hevc-main10-61': 183,
};

function maxLevel(probe: ProfileProbe, levels: Record<string, number>): number | undefined {
  let highest: number | undefined;
  for (const r of probe.media) {
    const level = levels[r.id];
    if (typeof level === 'number' && accepted(r) && (highest === undefined || level > highest)) {
      highest = level;
    }
  }
  return highest;
}

function videoCodecs(probe: ProfileProbe): string[] {
  const list: string[] = [];
  if (codecOk(probe, ...startsWith(probe, 'h264-'))) list.push('h264');
  if (codecOk(probe, ...startsWith(probe, 'hevc-'))) list.push('hevc');
  if (codecOk(probe, 'vp9-webm', 'vp9-mp4-p2')) list.push('vp9');
  if (codecOk(probe, ...startsWith(probe, 'av1-'))) list.push('av1');
  return list;
}

/** TrueHD is never listed, whatever a probe says: Silo converts it for this client. */
function audioCodecs(probe: ProfileProbe): string[] {
  const list: string[] = [];
  if (codecOk(probe, 'aac-lc', 'he-aac')) list.push('aac');
  if (codecOk(probe, 'mp3')) list.push('mp3');
  if (codecOk(probe, 'ac3')) list.push('ac3');
  if (codecOk(probe, 'eac3')) list.push('eac3');
  if (codecOk(probe, 'dts', 'dts-express')) list.push('dts');
  if (codecOk(probe, 'flac')) list.push('flac');
  if (codecOk(probe, 'opus-mp4', 'opus-webm')) list.push('opus');
  if (codecOk(probe, 'vorbis')) list.push('vorbis');
  return list;
}

/**
 * HDR10 and HLG follow the TV's own HDR flag when it could be read, and the engine's display query
 * (`dynamic-range: high`) when it could not. Dolby Vision profiles need the DV flag and the dvh1/dvhe
 * probe answer for that profile, so a TV whose flags cannot be read claims none. HDR10+ is never
 * claimed: nothing has shown the TV plays it.
 */
function hdrDetails(probe: ProfileProbe): Hdr {
  const dolbyVision: S['DolbyVisionProfileCapabilityV3'][] = [];
  if (probe.hdr.dolbyVision) {
    for (const { profile, levels } of DOLBY_VISION_PROFILES) {
      const max = maxLevel(probe, levels);
      if (max !== undefined) dolbyVision.push({ profile, max_level: max });
    }
  }
  const hdr = probe.hdr.known ? probe.hdr.hdr : probe.display.dynamicRangeHigh;
  return {
    hdr10: hdr,
    hdr10_plus: false,
    hlg: hdr,
    dolby_vision_profiles: dolbyVision.map(({ profile }) => profile),
    ...(dolbyVision.length > 0 && { dolby_vision_profile_levels: dolbyVision }),
  };
}

function anyHdr(hdr: Hdr): boolean {
  return hdr.hdr10 || hdr.hlg || hdr.dolby_vision_profiles.length > 0;
}

/**
 * The panel's resolution class. The platform's own panel size wins; without one it is the CSS
 * size times the device pixel ratio.
 */
function maxResolution(display: DisplayInfo, panel: ProfileProbe['panel']): string {
  const lines = panel
    ? Math.min(panel.width, panel.height)
    : Math.min(display.width, display.height) * display.devicePixelRatio;
  if (lines >= 2160) return '2160p';
  if (lines >= 1440) return '1440p';
  if (lines >= 1080) return '1080p';
  return '720p';
}

function videoDecode(probe: ProfileProbe): S['VideoDecodeCapabilityV3'][] {
  // On the declared tier these entries only narrow the flat lists, so they carry just the bounds
  // the probe measured: the highest level that answered and the bit depths.
  const hardware = probe.isTv;
  const entries: S['VideoDecodeCapabilityV3'][] = [];
  const h264 = maxLevel(probe, H264_LEVELS);
  if (h264 !== undefined) {
    entries.push({ codec: 'h264', hardware, levels: [h264], bit_depths: [8] });
  }
  const hevc = maxLevel(probe, HEVC_LEVELS);
  if (hevc !== undefined) {
    const depths: number[] = [];
    if (codecOk(probe, 'hevc-main-40', 'hevc-main-51')) depths.push(8);
    if (codecOk(probe, ...startsWith(probe, 'hevc-main10'))) depths.push(10);
    entries.push({ codec: 'hevc', hardware, levels: [hevc], bit_depths: depths });
  }
  return entries;
}

export function buildClientCapabilities(probe: ProfileProbe): ClientCapabilities {
  const codecsVideo = videoCodecs(probe);
  const hdr = hdrDetails(probe);
  const containers = originalContainers(probe);
  return {
    // The browser can only say yes or no per codec string, which is the "declared" tier. The
    // TV's decoders are hardware, but nothing here enumerates them, so no stricter tier.
    video_evidence: 'declared',
    audio_evidence: 'declared',
    codecs_video: codecsVideo,
    codecs_video_hardware: probe.isTv ? codecsVideo : [],
    codecs_audio: audioCodecs(probe),
    containers,
    max_resolution: maxResolution(probe.display, probe.panel),
    hdr: anyHdr(hdr),
    hdr_details: hdr,
    video_decode: videoDecode(probe),
  };
}

/**
 * Containers the engine plays from a direct file. webOS's native pipeline plays Matroska although
 * canPlayType answers '' for it, so there it is listed without a probe answer.
 */
function originalContainers(probe: ProfileProbe): string[] {
  const list: string[] = [];
  if (containerOk(probe, 'mp4')) list.push('mp4');
  if (probe.isTv || containerOk(probe, 'mkv')) list.push('mkv');
  if (containerOk(probe, 'webm')) list.push('webm');
  return list;
}

/** What the player draws itself, as the device profile declares it (also read by subtitleAuto). */
export const SUBTITLES: Delivery['subtitles'] = {
  // The player draws WebVTT sidecars itself (src/playback/subtitles). Nothing else is claimed:
  // no ASS styling, no bitmap subtitles, no fonts, no native embedded tracks; bitmap tracks fall
  // back to burn-in on the server. The HLS subtitle-rendition features are not opted into.
  sidecar_text: true,
  embedded_text: false,
  ass_styling: false,
  embedded_bitmap: false,
  sidecar_bitmap: false,
  font_attachments: false,
};

function delivery(init: Partial<Delivery> & Pick<Delivery, 'enabled'>): Delivery {
  return {
    supported_on_device: init.enabled,
    containers: [],
    video_codecs: [],
    audio_decode_codecs: [],
    audio_passthrough_codecs: [],
    features: [],
    auth_header_refresh: false,
    validated_claims: [],
    transformations: [],
    subtitles: SUBTITLES,
    ...init,
  };
}

/** The HLS client feature hls.js covers: playlists with EXT-X-DEFINE variables (HLS version 8). */
export const HLS_VARIABLE_SUBSTITUTION = 'hls_variable_substitution_v1';
/**
 * The HLS URLs may carry `silo_transport`, which names the transport they belong to: a player that a
 * replan has replaced is then refused instead of restarting the new transcode. Any HLS player
 * qualifies, because the app passes the URL on as sent and the playlist repeats the marker.
 */
export const HLS_TRANSPORT_MARKER = 'hls_transport_marker_v1';
export const NATIVE_AUDIO_SELECTION = 'client_selected_audio_track_v1';

/** True when MSE accepted any of these probe rows: hls.js feeds the decoder through MSE only. */
function mseOk(probe: ProfileProbe, ...ids: string[]): boolean {
  return ids.some((id) => row(probe, id)?.mse === true);
}

/**
 * False when MSE refused this audio codec together with this video codec. The server's HLS carries
 * both in one stream, which hls.js feeds into one buffer. Only the Dolby pairs have a probe row.
 */
function pairOk(probe: ProfileProbe, audio: string, video: string): boolean {
  return row(probe, `${audio}-${video === 'h264' ? 'avc' : video}`)?.mse !== false;
}

/** HLS is native on webOS; it counts when the engine answers for either HLS MIME type. */
function hlsSupported(probe: ProfileProbe): boolean {
  return containerOk(probe, 'hls-apple') || containerOk(probe, 'hls-x');
}

/**
 * The probe for a TV that plays Dolby Vision through its own HLS player. That player needs literal
 * HLS URLs and can only use codecs it accepted itself.
 */
export function nativeDolbyVisionProbe(probe: ProfileProbe): ProfileProbe | null {
  if (
    !probe.nativeDolbyVisionHls ||
    !probe.hdr.dolbyVision ||
    row(probe, 'dv-dvh1-08')?.canPlayType !== 'probably'
  )
    return null;
  const native = { ...probe, hlsJs: false, media: probe.media.map((r) => ({ ...r, mse: false })) };
  return hlsSupported(native) && videoCodecs(native).includes('hevc') ? native : null;
}

export function buildPlaybackContext(
  probe: ProfileProbe,
  caps = buildClientCapabilities(probe),
): PlaybackContext {
  const hdr = caps.hdr_details ?? hdrDetails(probe);
  const viaHlsJs = probe.hlsJs === true;
  const hls = viaHlsJs || hlsSupported(probe);
  // Server-packaged HLS: only the codecs HLS carries. Through hls.js they must also pass MSE,
  // which is stricter than canPlayType for the native player.
  let hlsVideo = caps.codecs_video.filter((c) => c === 'h264' || c === 'hevc');
  let hlsAudio = caps.codecs_audio.filter((c) => ['aac', 'ac3', 'eac3', 'mp3'].includes(c));
  if (viaHlsJs) {
    const mseIds: Record<string, string[]> = {
      h264: startsWith(probe, 'h264-'),
      hevc: startsWith(probe, 'hevc-'),
      aac: ['aac-lc', 'he-aac'],
      mp3: ['mp3'],
      ac3: ['ac3'],
      eac3: ['eac3'],
    };
    hlsVideo = hlsVideo.filter((c) => mseOk(probe, ...(mseIds[c] ?? [])));
    hlsAudio = hlsAudio.filter(
      (c) => mseOk(probe, ...(mseIds[c] ?? [])) && hlsVideo.every((v) => pairOk(probe, c, v)),
    );
  }

  const output: S['OutputContextV3'] = { hdr_details: hdr, sink_type: 'hdmi' };
  // The display is "exact" when the platform answered: the TV's flags, or else the engine's display
  // query. When neither answered, the display is "unknown" and none is sent.
  if (probe.hdr.known || probe.display.dynamicRangeHigh)
    output.display = { hdr_evidence: 'exact', hdr_types: hdr };

  const platformDetails: Record<string, string> = {
    // The protocol has no Atmos field at this evidence tier; kept for the server's diagnostics.
    dolby_atmos: probe.hdr.atmos ? 'true' : 'false',
    ui_resolution: `${probe.display.width}x${probe.display.height}`,
  };

  return {
    protocol_version: 3,
    form_factor: 'tv',
    app_version: probe.appVersion,
    device: {
      platform: probe.siloPlatform,
      ...(probe.manufacturer ? { manufacturer: probe.manufacturer } : {}),
      ...(probe.osVersion ? { os_version: probe.osVersion } : {}),
      platform_details: platformDetails,
    },
    output,
    deliveries: {
      original_http: delivery({
        enabled: true,
        containers: caps.containers,
        video_codecs: caps.codecs_video,
        audio_decode_codecs: caps.codecs_audio,
        validated_claims: probe.nativeAudioSelection ? [NATIVE_AUDIO_SELECTION] : [],
      }),
      hls: hls
        ? delivery({
            enabled: true,
            containers: ['hls'],
            video_codecs: hlsVideo,
            audio_decode_codecs: hlsAudio,
            features: viaHlsJs
              ? [HLS_VARIABLE_SUBSTITUTION, HLS_TRANSPORT_MARKER]
              : [HLS_TRANSPORT_MARKER],
          })
        : delivery({
            enabled: false,
            failure_reason: 'hls_not_supported',
          }),
      progressive: delivery({
        enabled: false,
        failure_reason: 'disabled_pending_seekable_transport',
      }),
    },
  };
}
