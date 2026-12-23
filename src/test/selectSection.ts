import { fireEvent, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { KEY, pressKey } from './keys';

/**
 * Selects a section of the settings by its entry in the list: the focus goes to the entry, which
 * shows nothing yet, and OK shows its rows. The focus stays on the entry.
 */
export async function selectSection(entry: HTMLElement): Promise<void> {
  fireEvent.mouseMove(entry);
  await waitFor(() => expect(entry).toHaveFocus());
  await pressKey(KEY.enter);
  await waitFor(() => expect(entry).toHaveAttribute('aria-current', 'page'));
}
