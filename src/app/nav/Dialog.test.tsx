import { act, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { KEY, pressKey } from '../../test/keys';
import { ConfirmDialog } from '.';

it('asks once: while the answer is on its way neither button acts, and the pressed one keeps the focus', async () => {
  const onCancel = vi.fn();
  const sent = vi.fn();
  let answer!: () => void;
  function Question() {
    const [busy, setBusy] = useState(false);
    answer = () => setBusy(false);
    return (
      <ConfirmDialog
        name="test"
        title="Sure?"
        cancel="No"
        confirm="Yes"
        busy={busy}
        onCancel={onCancel}
        onConfirm={() => {
          sent();
          setBusy(true);
        }}
      />
    );
  }
  render(<Question />);
  const [no, yes] = screen.getAllByRole('button');
  await waitFor(() => expect(no).toHaveFocus());
  await pressKey(KEY.down);
  await pressKey(KEY.enter);
  expect(yes).toHaveAttribute('aria-busy', 'true');
  await pressKey(KEY.enter);
  expect(yes).toHaveFocus();
  act(() => no!.click());
  expect(onCancel).not.toHaveBeenCalled();
  expect(sent).toHaveBeenCalledTimes(1);

  // A refused request can be sent again from where the focus is.
  act(answer);
  await pressKey(KEY.enter);
  expect(sent).toHaveBeenCalledTimes(2);
});
