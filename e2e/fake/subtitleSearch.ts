import type { Area } from './area.ts';

export interface SubtitleSearchOptions {
  /**
   * The server can search subtitle providers, which find twelve subtitles, or none. Without
   * `pills`, "Second Title" then has one file, without subtitles.
   */
  subtitleSearch?: 'results' | 'none';
}

const RELEASE =
  'Second.Title.2021.Directors.Cut.German.DL.2160p.UHD.BluRay.REMUX.DV.HDR10Plus.HEVC.TrueHD.7.1.Atmos-A.Very.Long.Release.Group.Name.That.Does.Not.End.Where.Anyone.Would.Expect.It.To.And.Goes.On';

const RESULTS = Array.from({ length: 12 }, (_, index) => ({
  id: `r${index + 1}`,
  language: 'de',
  provider: index % 2 === 0 ? 'opensubtitles' : 'subdl',
  release_name: index === 0 ? RELEASE : `Second.Title.2021.German.1080p.WEB-Group${index + 1}`,
  score: 95 - index * 8,
  hearing_impaired: index % 3 === 0,
  downloads: 12_345 - index * 1000,
  format: 'srt',
}));

/** The subtitle providers. A download joins the plans of the playback area and the file's list of the watch area. */
export const subtitleSearchArea: Area = ({ subtitleSearch }, { storedSubtitles }) => ({
  recordedBodies: /^\/api\/v2\/subtitles\/(search|download)$/,
  answer({ route, body, send }) {
    if (!subtitleSearch) return false;
    switch (route) {
      case 'GET /api/v2/subtitles/providers/status':
        return send(200, {
          state: 'available',
          allowed: true,
          enabled: true,
          providers: ['opensubtitles', 'subdl'],
          revision: 'r',
          schema_version: 1,
        });
      case 'POST /api/v2/subtitles/search':
        return send(200, {
          results: subtitleSearch === 'results' ? RESULTS : [],
          warnings: ['subsource did not answer.'],
        });
      case 'POST /api/v2/subtitles/download': {
        const asked = JSON.parse(body) as { media_file_id: string; release_name: string };
        storedSubtitles.push(asked.release_name);
        return send(200, {
          subtitle: {
            ...asked,
            id: String(storedSubtitles.length),
            created_at: '2026-01-01T00:00:00.000Z',
            format: 'srt',
            timing: { offset_ms: 0, scale: 1 },
          },
        });
      }
      default:
        return false;
    }
  },
});
