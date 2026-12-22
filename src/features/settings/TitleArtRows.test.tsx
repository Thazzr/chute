import { useState } from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FocusGroup, setFocus } from '../../app/nav';
import { Button } from '../../app/ui';
import { renderWithSilo } from '../../test/renderFlow';
import { TITLE_ART_KEY, TITLE_ART_RESET_KEY, TitleArtResetRow } from './TitleArtRows';
import type { TitleArtSetting } from './titleArt';

const idle = {
  saving: false,
  failed: null,
  resetToDefault: () => Promise.resolve(),
} as unknown as TitleArtSetting;

/** A group in which the reset row can leave, with a first stop that is not the main row. */
function Rows({ onReady }: { onReady: (hide: () => void) => void }) {
  const [reset, setReset] = useState(true);
  onReady(() => setReset(false));
  return (
    <FocusGroup focusKey="rows" boundary>
      <Button focusKey="first">First</Button>
      <Button focusKey={TITLE_ART_KEY}>Main</Button>
      {reset ? <TitleArtResetRow titleArt={idle} /> : null}
    </FocusGroup>
  );
}

const focus = (key: string) => act(async () => void (await setFocus(key)));

describe('the reset row of the title art', () => {
  it('hands the focus to the main row when it leaves while it holds the focus', async () => {
    let hide = () => {};
    renderWithSilo(<Rows onReady={(fn) => (hide = fn)} />);
    await focus(TITLE_ART_RESET_KEY);
    await waitFor(() => expect(screen.getByTestId(TITLE_ART_RESET_KEY)).toHaveFocus());
    act(() => hide());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Main' })).toHaveFocus());
  });

  it('leaves the focus where it is when it leaves from elsewhere', async () => {
    let hide = () => {};
    renderWithSilo(<Rows onReady={(fn) => (hide = fn)} />);
    await focus('first');
    await waitFor(() => expect(screen.getByRole('button', { name: 'First' })).toHaveFocus());
    act(() => hide());
    await waitFor(() => expect(screen.queryByTestId(TITLE_ART_RESET_KEY)).toBeNull());
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  });
});
