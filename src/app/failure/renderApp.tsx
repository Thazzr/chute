import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FailureBoundary } from './FailureBoundary';
import { FailedApp } from './messages';
import { recordFailure } from './record';

/**
 * Draws the app under the last boundary: what fails outside the screens (a provider, the app root)
 * ends in a message instead of a blank page. `onCaughtError` hears what any boundary below caught
 * and takes the place of React's own console report, which would write the message unscrubbed. An
 * error no boundary caught goes to `window` as React's default, and is recorded there.
 */
export function renderApp(container: Element, app: ReactNode): void {
  createRoot(container, { onCaughtError: (error) => recordFailure('render', error) }).render(
    <FailureBoundary fallback={<FailedApp />}>{app}</FailureBoundary>,
  );
}
