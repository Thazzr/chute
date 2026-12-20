import { vi } from 'vitest';

/** Runs the test as if the window had this device pixel ratio; undo with `vi.unstubAllGlobals()`. */
export function stubPixelRatio(ratio: number | undefined): void {
  vi.stubGlobal('devicePixelRatio', ratio);
}
