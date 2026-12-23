import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PORTRAIT_HASH } from '../../test/thumbhashFixtures';
import { RemoteStill } from './Artwork';
import { thumbhashColor } from './thumbhash';

const SRC = 'https://pictures.example.test/one.jpg';
const still = (props: { thumbhash?: string } = {}) => (
  <RemoteStill src={SRC} fallback={<span data-testid="fallback" />} {...props} />
);
const picture = () => document.querySelector('img');

/** The picture arrives with this natural width (jsdom loads no pictures). */
function loadAt(naturalWidth: number) {
  const img = picture()!;
  Object.defineProperty(img, 'naturalWidth', { value: naturalWidth });
  fireEvent.load(img);
}

describe('RemoteStill', () => {
  it('requests the given picture without a referrer and without a CORS mode', () => {
    render(still());
    expect(picture()).toHaveAttribute('src', SRC);
    expect(picture()).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(picture()).not.toHaveAttribute('crossorigin');
    expect(screen.queryByTestId('fallback')).toBeNull();
  });

  it('shows the ThumbHash colour behind the picture, and none without a ThumbHash', () => {
    const view = render(still({ thumbhash: PORTRAIT_HASH }));
    expect(screen.getByTestId('art').style.backgroundColor).toBe(thumbhashColor(PORTRAIT_HASH));
    expect(screen.getByTestId('art').style.backgroundColor).toMatch(/^rgb\(/);
    view.unmount();
    render(still());
    expect(screen.getByTestId('art').style.backgroundColor).toBe('');
  });

  it('gives way to the fallback when the request fails', () => {
    render(still());
    fireEvent.error(picture()!);
    expect(screen.getByTestId('fallback')).toBeInTheDocument();
    expect(picture()).toBeNull();
    expect(screen.queryByTestId('art')).toBeNull();
  });

  it("gives way to the fallback for the host's stand-in, a picture of 120 px", () => {
    render(still());
    loadAt(120);
    expect(screen.getByTestId('fallback')).toBeInTheDocument();
    expect(picture()).toBeNull();
  });

  it.each([121, 480])('keeps a picture of %i px', (naturalWidth) => {
    render(still());
    loadAt(naturalWidth);
    expect(picture()).toHaveAttribute('src', SRC);
    expect(screen.queryByTestId('fallback')).toBeNull();
  });

  it('does not ask again after a failure: the same props keep the fallback', () => {
    const view = render(still());
    fireEvent.error(picture()!);
    view.rerender(still());
    expect(screen.getByTestId('fallback')).toBeInTheDocument();
    expect(picture()).toBeNull();
  });
});
