import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { applyTextScale } from './textScale';
import { useCutText } from './useCutText';

afterEach(() => {
  vi.restoreAllMocks();
  applyTextScale(null);
});

function Paragraph({ text, room }: { text: string; room: number }) {
  const [ref, cut] = useCutText(text, room);
  return (
    <p ref={ref} role="note">
      {cut ? 'cut' : 'whole'}
    </p>
  );
}

it('goes by what the layout shows, not by the length, and looks again when the text size changes', () => {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(100);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(
    () => 90 * Number(document.documentElement.style.getPropertyValue('--text-scale') || 1),
  );
  render(<Paragraph text="longer than its room" room={5} />);
  expect(screen.getByRole('note')).toHaveTextContent('whole');
  act(() => applyTextScale(1.25));
  expect(screen.getByRole('note')).toHaveTextContent('cut');
  act(() => applyTextScale(1));
  expect(screen.getByRole('note')).toHaveTextContent('whole');
});
