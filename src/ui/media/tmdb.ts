// The pictures of titles that are not in the library. The server knows only TMDB's path of such a picture,
// so the app loads it from TMDB's image host, as Silo's web client does, and this file is the only place
// that builds such an address. What it returns goes into a plain <img>: no header, token or query of
// ours reaches that host.

const HOST = 'https://image.tmdb.org/t/p/';

type Kind = 'poster' | 'portrait' | 'backdrop';

/** The official sizes of each kind of picture and how many pixels wide they are, the narrowest first. */
const SIZES: Record<Kind, readonly (readonly [name: string, width: number])[]> = {
  poster: [
    ['w92', 92],
    ['w154', 154],
    ['w185', 185],
    ['w342', 342],
    ['w500', 500],
    ['w780', 780],
  ],
  // `h632` names a height; its pictures are about 421 px wide.
  portrait: [
    ['w45', 45],
    ['w185', 185],
    ['h632', 421],
  ],
  // Not `original`, which is often a 4K picture: a TV should not decode that.
  backdrop: [['w1280', 1280]],
};

/**
 * The address of the narrowest size that fills a slot of `width` device pixels (`slotWidth`,
 * `imageSlots`), or of the widest there is; null for a title or a person without a picture.
 */
export function tmdbPicture(path: string | undefined, kind: Kind, width: number): string | null {
  if (!path) return null;
  const sizes = SIZES[kind];
  const [size] = sizes.find(([, wide]) => wide >= width) ?? sizes[sizes.length - 1]!;
  return `${HOST}${size}${path}`;
}
