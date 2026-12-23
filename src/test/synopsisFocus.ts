import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { getCurrentFocusKey } from '../app/nav';
import { restoreDelayPassed } from './focusRestore';
import { KEY, pressKey } from './keys';

function expectFocusOn(focusKey: string): void {
  expect(getCurrentFocusKey()).toBe(focusKey);
  expect(document.activeElement?.getAttribute('data-focus-key')).toBe(focusKey);
}

/**
 * With the focus on a page's More button: opens the full text, closes it with `closeWith` (Back, or
 * OK on the dialog's Close button), and checks that More has the focus at once and keeps it, and
 * that Down goes on to `belowKey`. "At once" matters: More is the topmost button of these pages, so
 * the library's own restore lands on it too, a moment later.
 */
export async function expectSynopsisReturnsTo(
  moreKey: string,
  belowKey: string,
  closeWith: 'back' | 'enter',
): Promise<void> {
  expectFocusOn(moreKey);
  await pressKey(KEY.enter);
  await screen.findByTestId('synopsis-dialog');
  await waitFor(() => expect(getCurrentFocusKey()).toBe('synopsis-close'));
  await pressKey(KEY[closeWith]);
  expect(screen.queryByTestId('synopsis-dialog')).toBeNull();
  expectFocusOn(moreKey);
  await restoreDelayPassed();
  expectFocusOn(moreKey);
  await pressKey(KEY.down);
  expectFocusOn(belowKey);
}
