import type { Area } from './area.ts';

/** The theme songs of the detail pages. */
export interface ThemeOptions {
  /**
   * The server speaks the settings contract and the profile's `ui.theme_music_enabled` is this
   * value; the theme capability is available and "Second Title" (m2) has a theme song.
   */
  themeMusic?: boolean;
}

export const themesArea: Area = () => ({
  recordedBodies: /\/themes\/.*\/playback$/,
  answer({ route, send }) {
    switch (route) {
      case 'GET /api/v2/catalog/themes/capabilities':
        return send(200, {
          state: 'available',
          allowed: true,
          delivery: 'local_direct_play',
          transcode: true,
          cluster_routing: false,
          grant_lifetime_seconds: 60,
          revision: 'r1',
        });
      case 'POST /api/v2/catalog/items/42/themes/5/playback':
        // The grant points at a file the mock never serves: the app must stay quiet.
        return send(200, {
          url: '/audio/theme-grant.mp3',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          delivery: 'original',
          content_type: 'audio/mpeg',
        });
      default:
        return false;
    }
  },
});
