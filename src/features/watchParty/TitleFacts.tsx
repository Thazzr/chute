import { useT } from '../../i18n';
import { useNameEpisode } from '../../ui/media';
import { runtimeChip, type ItemDetail } from '../detail/info';

/** What a title is called and the few facts beside it; an episode stands under its series' title. */
export function TitleFacts({ detail }: { detail: ItemDetail }) {
  const t = useT();
  const nameEpisode = useNameEpisode();
  const { season_number: season, episode_number: episode, series_title: series } = detail;
  const { label, title } = nameEpisode(
    detail,
    season !== undefined && episode !== undefined
      ? t('hero.episodeIdentity', { season, episode })
      : null,
  );
  const meta = [detail.year, runtimeChip(detail.runtime ?? 0, t), detail.content_rating];
  return (
    <>
      <h2 className="detail-title">{series ?? title}</h2>
      {series ? (
        <p className="detail-subtitle">{[label, title].filter(Boolean).join(' – ')}</p>
      ) : null}
      <p className="detail-meta">{meta.filter(Boolean).join(' · ')}</p>
    </>
  );
}

/** Stands in for the facts while they are read. */
export function TitleFactsSkeleton() {
  return (
    <>
      <div className="skeleton-bar detail-skeleton-meta" />
      <div className="skeleton-bar detail-skeleton-title" />
      <div className="skeleton-bar detail-skeleton-meta" />
      <div className="skeleton-bar detail-skeleton-meta" />
    </>
  );
}
