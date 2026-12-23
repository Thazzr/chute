import { fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithSilo } from '../../test/renderFlow';
import { PORTRAIT_HASH } from '../../test/thumbhashFixtures';
import { FocusIndexMemory } from '../../ui/media';
import { thumbhashColor } from '../../ui/media/thumbhash';
import { youtubeStillUrl, type ItemVideo } from './extras';
import { TrailersRow, type TrailersRowProps } from './TrailersRow';

// A media URL that carries the session's token on whatever it is given: a still that went through
// it would show the token too.
vi.mock('../../ui/media/useMediaUrl', () => ({
  useMediaUrl: () => (reference: string | undefined) =>
    reference ? `${reference}?token=session-token` : null,
}));

const video = (site_key: string, name: string): ItemVideo => ({
  site: 'youtube',
  site_key,
  kind: 'trailer',
  is_official: false,
  name,
});
const FIRST = [video('aaaaaaaaaaa', 'One'), video('bbbbbbbbbbb', 'Two')];
const OTHER = [video('ccccccccccc', 'Three'), video('ddddddddddd', 'Four')];
const BACKDROP = 'https://silo.example.test/img/backdrop.webp';

/** The row, and a button that gives it the `OTHER` videos. */
function Host({ backdrop }: { backdrop: TrailersRowProps['backdrop'] }) {
  const [videos, setVideos] = useState(FIRST);
  const [memory] = useState(() => new FocusIndexMemory());
  return (
    <>
      <button onClick={() => setVideos(OTHER)}>other videos</button>
      <TrailersRow
        videos={videos}
        backdrop={backdrop}
        memory={memory}
        onRowFocused={() => undefined}
        onOpenYouTube={() => undefined}
      />
    </>
  );
}

const setup = (backdrop: Partial<TrailersRowProps['backdrop']> = {}) =>
  renderWithSilo(<Host backdrop={{ url: BACKDROP, thumbhash: undefined, ...backdrop }} />);
const card = (name: string) => screen.getByRole('button', { name: `${name}, YouTube` });
const pictureOf = (name: string) => card(name).querySelector('img')?.getAttribute('src');

describe('TrailersRow', () => {
  it("shows each video's own still, without the token the media URLs carry", () => {
    setup();
    expect(pictureOf('One')).toBe(youtubeStillUrl('aaaaaaaaaaa'));
    expect(pictureOf('Two')).toBe(youtubeStillUrl('bbbbbbbbbbb'));
    expect(pictureOf('One')).not.toBe(pictureOf('Two'));
    for (const name of ['One', 'Two']) {
      expect(new URL(pictureOf(name)!).search).toBe('');
      expect(pictureOf(name)).not.toContain('token');
    }
    // The backdrop, which does go through the media URL, carries it.
    fireEvent.error(card('One').querySelector('img')!);
    expect(pictureOf('One')).toBe(`${BACKDROP}?token=session-token`);
  });

  it("shows the colour of the title's backdrop while a still loads", () => {
    setup({ thumbhash: PORTRAIT_HASH });
    expect(within(card('One')).getByTestId('art').style.backgroundColor).toBe(
      thumbhashColor(PORTRAIT_HASH),
    );
  });

  it('replaces a failed still by the backdrop on that card only', () => {
    setup();
    fireEvent.error(card('One').querySelector('img')!);
    expect(pictureOf('One')).toBe(`${BACKDROP}?token=session-token`);
    expect(pictureOf('Two')).toBe(youtubeStillUrl('bbbbbbbbbbb'));
  });

  it('replaces a failed still by the title tile when the title has no backdrop', () => {
    setup({ url: undefined });
    fireEvent.error(card('One').querySelector('img')!);
    expect(card('One').querySelector('img')).toBeNull();
    expect(within(card('One')).getByTestId('art-tile')).toHaveTextContent('One');
  });

  it('shows the stills of other videos after a failure', () => {
    setup();
    fireEvent.error(card('One').querySelector('img')!);
    fireEvent.click(screen.getByRole('button', { name: 'other videos' }));
    expect(pictureOf('Three')).toBe(youtubeStillUrl('ccccccccccc'));
    expect(pictureOf('Four')).toBe(youtubeStillUrl('ddddddddddd'));
  });
});
