import { act } from '@testing-library/react';

/** The navigation library's own delay (AUTO_RESTORE_FOCUS_DELAY in its source; not exported). */
const RESTORE_DELAY_MS = 300;

/**
 * Waits until a focus restore that the navigation library scheduled when an element was removed has
 * run, so that a test sees where the focus stays and not where it is for a moment. A real wait: the
 * restore goes through promises of the library, and the screens under test use real timers.
 */
export async function restoreDelayPassed(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, RESTORE_DELAY_MS + 60));
  });
}
