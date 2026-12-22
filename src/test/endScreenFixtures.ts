// What the end screen of an episode reads beside the playback itself: the series' season list with
// two episodes (the second is the next one) and the On Deck row (empty).
import { HttpResponse, http } from 'msw';
import type { SetupServer } from 'msw/node';
import { BASE_URL } from './apiFixtures';
import { episodeOf, seasonOf } from './detailFixtures';
import { serveOnDeck } from './onDeckFixtures';
import { watchDetail, watchVersion } from './playbackFixtures';

/** The first episode of "A Show", as the watch data of a playback names it. */
export const firstEpisodeWatch = () =>
  watchDetail({
    content_id: 'e11',
    type: 'episode',
    series_id: 'ser1',
    series_title: 'A Show',
    season_number: 1,
    episode_number: 1,
    title: 'Episode 1.1',
    versions: [watchVersion()],
  });

/** Registers the reads of the end screen of `firstEpisodeWatch`. */
export function serveEndScreenReads(server: SetupServer) {
  serveOnDeck(server);
  server.use(
    http.get(`${BASE_URL}/api/v2/catalog/series/*`, ({ request }) => {
      const match = /\/seasons(?:\/(\d+)\/episodes)?$/.exec(new URL(request.url).pathname);
      if (!match) return new HttpResponse(null, { status: 404 });
      if (match[1] === undefined) return HttpResponse.json({ items: [seasonOf(1)] });
      return HttpResponse.json({ items: [episodeOf(1, 1), episodeOf(1, 2)] });
    }),
  );
}
