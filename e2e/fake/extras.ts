import type { Page } from '@playwright/test';
import { plainPicture } from './media.ts';

export interface ExtrasOptions {
  /**
   * "Second Title" (m2) and the series (s1) have two local extras (a trailer with a title, a
   * featurette without one) and one YouTube video; the first extra's file answers the playback
   * calls like any title. Needs the test's page (see `startFakeSilo`).
   */
  extras?: boolean;
  /**
   * With `extras`: two more YouTube videos after the first. YouTube has no still of the last one
   * and answers it the way it answers an unknown video: 404 with a picture of 120x90.
   */
  moreVideos?: boolean;
  /** YouTube's picture host cannot be reached: every request for a still fails. */
  stillsUnreachable?: boolean;
}

/** A request to YouTube's picture host, which the fake answers itself. */
export interface StillRequest {
  method: string;
  url: string;
  /** Every header the browser sent, by its lower-case name. */
  headers: Record<string, string>;
}

/** The YouTube videos of an `extras` server; `moreVideos` adds the second and the third. */
const VIDEOS = [
  {
    site: 'youtube',
    site_key: 'dQw4w9WgXcQ',
    kind: 'teaser',
    is_official: true,
    name: 'The Teaser',
  },
  { site: 'youtube', site_key: 'e2eStill-02', kind: 'clip', is_official: false, name: 'The Clip' },
  {
    site: 'youtube',
    site_key: 'e2eGone--03',
    kind: 'trailer',
    is_official: false,
    name: 'The Lost One',
  },
];
/** The one of them YouTube has no still of. */
const VIDEO_WITHOUT_STILL = 'e2eGone--03';

/** What the detail page of a title with extras adds. */
export const extrasOf = (options: ExtrasOptions) => ({
  extras: [
    {
      content_id: 'local-x1',
      kind: 'trailer',
      title: 'Official Trailer',
      duration_seconds: 125,
    },
    { content_id: 'local-x2', kind: 'featurette', duration_seconds: 600 },
  ],
  videos: options.moreVideos ? VIDEOS : VIDEOS.slice(0, 1),
});

/**
 * Takes over YouTube's picture host for the page, so that no test reaches the real one. A server
 * that lists videos without a page to do that for fails here, before a request can go out.
 */
export async function routeStills(
  options: ExtrasOptions,
  page: Page | undefined,
): Promise<StillRequest[]> {
  if (!page) {
    if (options.extras || options.moreVideos) {
      throw new Error(
        "This fake Silo lists YouTube videos: pass the test's page, startFakeSilo(options, page), so that their stills are not requested from YouTube.",
      );
    }
    return [];
  }
  const requests: StillRequest[] = [];
  const pictures = VIDEOS.filter((video) => video.site_key !== VIDEO_WITHOUT_STILL).map(
    (video) => `https://i.ytimg.com/vi/${video.site_key}/hqdefault.jpg`,
  );
  await page.route('https://i.ytimg.com/**', async (route) => {
    const request = route.request();
    const url = request.url();
    requests.push({ method: request.method(), url, headers: await request.allHeaders() });
    if (options.stillsUnreachable) return route.abort('internetdisconnected');
    const found = pictures.includes(url);
    return route.fulfill({
      status: found ? 200 : 404,
      contentType: 'image/svg+xml',
      body: found
        ? plainPicture(480, 360, 'rgb(40,90,160)')
        : plainPicture(120, 90, 'rgb(120,120,120)'),
    });
  });
  return requests;
}
