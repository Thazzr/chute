import { mapKey as mapSharedKey, type RemoteKey } from '../shared/keys';

/** The codes only Samsung's remote sends; the other keys have the codes webOS uses too. */
const KEY_CODES: Readonly<Record<number, RemoteKey>> = {
  10009: 'back',
  10252: 'playPause',
};

export const mapKey = (e: KeyboardEvent): RemoteKey | null =>
  KEY_CODES[e.keyCode] ?? mapSharedKey(e);

// The TV keeps these keys to itself until an app registers them. Arrows, OK and Back always arrive.
const KEYS_TO_REGISTER = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaRewind',
  'MediaFastForward',
  'ColorF0Red',
  'ColorF1Green',
  'ColorF2Yellow',
  'ColorF3Blue',
];

export function registerRemoteKeys(): void {
  for (const name of KEYS_TO_REGISTER) {
    try {
      window.tizen!.tvinputdevice!.registerKey(name);
    } catch {
      // Not on this remote, or no input API: the other keys still work.
    }
  }
}
