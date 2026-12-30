import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/** Opens a page from the menu of a tab, by the entry's name or by the one the menu opens on. */
export async function pickFromGroup(group: string, entry?: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: group }));
  const menu = await screen.findByRole('menu', { name: group });
  await waitFor(() => expect(menu).toContainElement(document.activeElement as HTMLElement));
  // An entry can come only with the server's answer.
  fireEvent.click(
    entry === undefined
      ? document.activeElement!
      : await screen.findByRole('menuitem', { name: entry }),
  );
}
