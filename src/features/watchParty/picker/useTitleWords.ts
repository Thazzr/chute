import { useT } from '../../../i18n';
import { useNameEpisode } from '../../../ui/media';
import { isEpisodeDetail, type ItemDetail } from '../../detail/info';
import { suggestionFields } from './choice';

/** What a room is told of a title, and the title's name on one line: an episode's with its series. */
export function useTitleWords() {
  const t = useT();
  const nameEpisode = useNameEpisode();
  const fieldsOf = (detail: ItemDetail) =>
    suggestionFields(detail, nameEpisode, (season, episode) =>
      t('hero.episodeIdentity', { season, episode }),
    );
  return {
    fieldsOf,
    nameOf: (detail: ItemDetail) =>
      fieldsOf(detail)[isEpisodeDetail(detail) ? 'subtitle' : 'title'] ?? '',
  };
}
