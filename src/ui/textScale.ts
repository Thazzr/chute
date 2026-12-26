import { useSyncExternalStore } from 'react';

// The factor all text is drawn at (the open profile's text size). It lives in --text-scale on the
// root element, where the stylesheets read it; the measures computed in TypeScript read it from there.
const PROPERTY = '--text-scale';
const listeners = new Set<() => void>();

/** The scale applied now; 1 while no profile set one. */
const textScale = () => Number(document.documentElement.style.getPropertyValue(PROPERTY) || 1);

/** Sets the scale of the whole app; null takes it back to the stylesheet's 1. */
export function applyTextScale(scale: number | null): void {
  // null as the value removes the property.
  document.documentElement.style.setProperty(PROPERTY, scale === null ? null : String(scale));
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The applied scale, for a measure that has to follow it (see `ui/media/measures.ts`). */
export function useTextScale(): number {
  return useSyncExternalStore(subscribe, textScale);
}
