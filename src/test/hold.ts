import { act, fireEvent } from '@testing-library/react';
import { HOLD_OK_MS } from '../app/nav';
import { KEY, pressKey } from './keys';

/** Holds OK on the element with the focus until it counts as a hold, then lets go. */
export async function holdOk(): Promise<void> {
  fireEvent.keyDown(window, { keyCode: KEY.enter });
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, HOLD_OK_MS + 50)));
  fireEvent.keyUp(window, { keyCode: KEY.enter });
}

/** The remote's yellow key, which opens what a held OK opens, without the wait. */
export const pressYellowKey = (): Promise<void> => pressKey(405);
