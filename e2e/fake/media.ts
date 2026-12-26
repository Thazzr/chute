import type { Area } from './area.ts';

/** The pictures the answers point at. */
export const mediaArea: Area = () => ({
  answer({ method, path, sendFile }) {
    if (method === 'GET' && /^\/img\/(logo|still-\w+|poster-\w+)\.png$/.test(path)) {
      // A 1x1 transparent PNG; the logo box gives it its size.
      return sendFile(
        'image/png',
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
          'base64',
        ),
      );
    }
    if (method === 'GET' && path === '/img/bd-bright.svg') {
      // A plain light grey picture of a known brightness (200 of 255).
      return sendFile('image/svg+xml', plainPicture(1920, 1080, 'rgb(200,200,200)'));
    }
    if (method === 'GET' && path === '/img/bd-card.svg') {
      // A darker grey than the full picture, so a test can tell the two apart.
      return sendFile('image/svg+xml', plainPicture(300, 169, 'rgb(60,60,60)'));
    }
    return false;
  },
});

/** An SVG of one colour. */
export const plainPicture = (width: number, height: number, fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${fill}"/></svg>`;
