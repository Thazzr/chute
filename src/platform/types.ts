import type { RemoteKey } from './shared/keys';
import type { OpenYouTubeResult } from './shared/youtube';
import type { DecodingResult, DisplayInfo, ProbeEnv, ProbeRow } from './shared/mediaProbe';

export type { RemoteKey } from './shared/keys';
export type {
  Candidate,
  DecodingResult,
  DisplayInfo,
  ProbeEnv,
  ProbeRow,
} from './shared/mediaProbe';

export interface ScreenInfo {
  width: number;
  height: number;
  colorDepth: number;
}

export type { OpenYouTubeResult } from './shared/youtube';

export type Part<T> = T | { error: string };

export interface DeviceInfo {
  platform: 'browser' | 'webos' | 'tizen';
  userAgent: string;
  screen: ScreenInfo;
  devicePixelRatio: number;
  /** Chromium major version from the user agent, when present. */
  chromeMajor?: number | null;
  /** Parsed window.webOSSystem.deviceInfo; absent when missing or unparsable. */
  deviceInfo?: Record<string, unknown> | null;
  platformVersion?: string | null;
  systemInfo?: Part<Record<string, unknown>>;
  /** Raw getConfigs response; the key names are not known in advance. */
  configs?: Part<Record<string, unknown>>;
  /** What a Samsung TV answered, by the name of the query; an error stands as its text. */
  tizenFacts?: Record<string, string>;
}

/** The TV's own HDR and audio flags, from named config keys only. */
export interface HdrConfig {
  /**
   * True when the TV reported a recognized supportHDR value. Otherwise the playback profile
   * falls back to the display query to determine HDR support.
   */
  known: boolean;
  hdr: boolean;
  dolbyVision: boolean;
  atmos: boolean;
}

/** The version of the TV's system, as its maker counts it, and that of the firmware it came with. */
export interface SystemVersion {
  sdkVersion: string;
  firmwareVersion: string | null;
}

/** How the TV reaches the network, in the words the Silo speed-test result uses. */
export type NetworkTransport = 'wifi' | 'ethernet' | 'other';

export interface ProxyFetchRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface ProxyFetchResponse {
  returnValue: true;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

export interface ProxyPingResponse {
  returnValue: true;
  node: string;
  /** The sender as the service received it; shows the real caller-id format on the device. */
  sender: string;
}

/** A small key-value store. It never throws: failures read as "nothing stored". */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/**
 * Everything that differs between the TV platforms (webOS, Samsung Tizen) and the browser.
 * Screens, features, the API layer and the playback logic talk only to this interface.
 */
export interface Platform {
  readonly id: 'webos' | 'tizen' | 'browser';
  /** The value Silo expects as `X-Silo-Device-Platform` and `device.platform`. */
  readonly siloPlatformId: 'webos' | 'web';
  /** True on a TV: the playback profile then reports hardware decoding and native containers. */
  readonly isTv: boolean;
  /** Device manufacturer for the playback profile, when the platform has a fixed one. */
  readonly manufacturer: string | null;
  /** Human-readable device name for `X-Silo-Device-Name`; `modelName` is added when known. */
  deviceLabel(modelName?: string | null): string;

  readDeviceInfo(): Promise<DeviceInfo>;
  readHdrConfig(): Promise<HdrConfig>;
  /** Chromium major version of the web engine, or null when it cannot be told. */
  readChromeMajor(): number | null;
  /** Model from launch-time device info, when available without a service call. */
  readModelName?(): string | null;
  /**
   * The version for a viewer's report and for the server, or null when the TV does not tell. It
   * takes a service call: `platformVersion` of the launch-time device info can be the firmware's
   * number (seen on webOS 26).
   */
  readSystemVersion(): Promise<SystemVersion | null>;
  /** The physical panel in device pixels when the platform reports it, otherwise null. */
  readPanelSize(): { width: number; height: number } | null;

  /** Whether single-layer Dolby Vision goes to the TV's own HLS player instead of hls.js. */
  nativeDolbyVisionHls(): boolean;
  /** Whether the TV's player can switch embedded audio tracks, given an engine that lists them. */
  readonly nativeAudioSelection: boolean;
  /** Whether this player can leave a leading TrueHD track out of its native audio list. */
  canOmitTrueHd(env: ProbeEnv): boolean;
  /** Whether what lies behind the top bar is blurred glass; otherwise a gradient takes its place. */
  drawsGlass(): boolean;

  /**
   * How the TV is connected right now: the cable wins when both are up, 'other' when neither is or
   * nothing can be read (a browser, a refused call). Only that word is read: the platform's answer
   * also holds the network's name and addresses, which stay out of the app.
   */
  readNetworkTransport(): Promise<NetworkTransport>;

  /** Launch parameters of this start (platform launch parameters merged with the query string). */
  readLaunchParams(): Record<string, unknown>;
  /** Calls `handler` when the running app is launched again; returns the unsubscribe function. */
  onRelaunch(handler: (params: Record<string, unknown>) => void): () => void;

  mapKey(e: KeyboardEvent): RemoteKey | null;
  /** Closes the app. Call it only after the app's own exit confirmation. */
  exitApp(): void;

  /**
   * Hands a YouTube video (by its id) to the TV's YouTube app; nothing is fetched from Google by
   * this app. Answers 'unavailable' for an id that is not a plain video id and when the platform
   * has no YouTube app to hand over to.
   */
  openYouTubeVideo(videoId: string): Promise<OpenYouTubeResult>;

  readonly storage: KeyValueStore;
  /**
   * Opens the store for sign-ins, as protected as the platform allows (encrypted where the engine
   * can). It resolves to `storage` itself where nothing better exists, and never rejects.
   */
  openSecretStore(): Promise<KeyValueStore>;

  /** Present only where a bundled service can send requests outside the web engine's CORS rules. */
  proxyFetch?: (req: ProxyFetchRequest) => Promise<ProxyFetchResponse>;
  proxyPing?: () => Promise<ProxyPingResponse>;

  /** `env` lets tests script the answers; by default the web engine is asked. */
  probeMedia(env?: ProbeEnv): ProbeRow[];
  probeDisplay(): DisplayInfo;
  probeDecodingInfo(): Promise<Record<string, DecodingResult> | null>;
}
