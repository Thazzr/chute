import { getPlatform } from '../../platform';

// "Less motion": screens and focus change without sliding or fading. The server has no key for it,
// so it is one value for this TV, kept like `resumeRewind`.
const STORAGE_KEY = 'chute.settings.lessMotion';

/** The viewer's choice; until there is one, what the engine reports. */
export function getLessMotion(): boolean {
  const stored = getPlatform().storage.get(STORAGE_KEY);
  if (stored !== null) return stored === 'on';
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Sets the attribute src/styles/tokens.css selects on. */
export function applyLessMotion(on: boolean = getLessMotion()): void {
  document.documentElement.setAttribute('data-less-motion', String(on));
}

export function setLessMotion(on: boolean): void {
  getPlatform().storage.set(STORAGE_KEY, on ? 'on' : 'off');
  applyLessMotion(on);
}
