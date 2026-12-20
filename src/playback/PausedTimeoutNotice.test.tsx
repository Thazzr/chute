import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithSilo } from '../test/renderFlow';
import { PausedTimeoutNotice } from './PausedTimeoutNotice';

afterEach(cleanup);

const PLAY = 415;
const PLAY_PAUSE = 179;

function render() {
  const onContinue = vi.fn();
  const view = renderWithSilo(
    <PausedTimeoutNotice title="Title" position={754} onContinue={onContinue} onExit={vi.fn()} />,
  );
  return { onContinue, view };
}

describe('PausedTimeoutNotice keys', () => {
  it.each([PLAY, PLAY_PAUSE])(
    'takes key %i as its own: it continues and is not passed on',
    (code) => {
      const { onContinue } = render();
      // fireEvent answers false when a listener called preventDefault.
      expect(fireEvent.keyDown(window, { keyCode: code })).toBe(false);
      expect(onContinue).toHaveBeenCalledTimes(1);
    },
  );

  it('leaves other keys alone', () => {
    const { onContinue } = render();
    expect(fireEvent.keyDown(window, { keyCode: 65 })).toBe(true);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('stops listening once it is gone', () => {
    const { onContinue, view } = render();
    view.unmount();
    fireEvent.keyDown(window, { keyCode: PLAY });
    fireEvent.keyDown(window, { keyCode: PLAY_PAUSE });
    expect(onContinue).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
