import { fireEvent, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { pressKey } from '../../test/keys';
import { usePointerInUse } from '.';

/** The TV reports that it hid the cursor as a key. */
const CURSOR_HIDDEN = 1537;

it('has the pointer in use from its first movement, also beside every element, to the next key', async () => {
  const { result } = renderHook(() => usePointerInUse());
  expect(result.current).toBe(false);
  fireEvent.mouseMove(document.body);
  expect(result.current).toBe(true);
  await pressKey(CURSOR_HIDDEN);
  expect(result.current).toBe(false);
});
