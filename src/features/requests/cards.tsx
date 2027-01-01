import { useMemo } from 'react';
import { useT, type MessageKey } from '../../i18n';
import {
  Artwork,
  CardFrame,
  CardPill,
  imageSlots,
  slotWidth,
  tmdbPicture,
  type CardContext,
} from '../../ui/media';
import type { DetailTarget } from '../detail/detailMemory';
import { SEASON_CARD } from '../detail/layout';
import {
  requestTitleKey,
  type RequestSeason,
  type RequestTarget,
  type RequestTitle,
} from './queries';
import { seasonFacts, seasonTag } from './seasonChoice';
import { standing } from './standing';

/** What a card opens: the library's own page of a title it has, else the page to request it from. */
export interface RequestCardHandlers {
  onOpenDetail: (target: DetailTarget) => void;
  onOpenRequest: (target: RequestTarget) => void;
}

type AnyTitle = Pick<RequestTitle, 'media_type' | 'tmdb_id' | 'year' | 'library_content_id'>;

const isSeries = (title: AnyTitle) => title.media_type === 'series';

/** "Series · 2024" */
export const kindAndYear = (title: AnyTitle, t: (key: MessageKey) => string): string =>
  [t(isSeries(title) ? 'detail.kicker.series' : 'detail.kicker.movie'), title.year]
    .filter(Boolean)
    .join(' · ');

export function openTitle(
  title: AnyTitle,
  { onOpenDetail, onOpenRequest }: RequestCardHandlers,
): void {
  if (title.library_content_id) onOpenDetail({ itemId: title.library_content_id });
  else {
    onOpenRequest({ mediaType: isSeries(title) ? 'series' : 'movie', tmdbId: title.tmdb_id });
  }
}

type CardPlace = 'poster' | 'grid';

const posterUrl = (title: RequestTitle, place: CardPlace) =>
  tmdbPicture(
    title.poster_path,
    'poster',
    place === 'grid' ? imageSlots.gridPoster() : imageSlots.rowPoster(),
  );

/**
 * A poster card like every other one, with a word in the corner for where the title stands. The library
 * may have nothing of it to play or to mark, so there is no play key, no play disc and no menu.
 */
function RequestCard({
  title,
  place,
  focusKey,
  onFocused,
  onOpen,
}: {
  title: RequestTitle;
  place: CardPlace;
  focusKey: string;
  onFocused: () => void;
  onOpen: () => void;
}) {
  const t = useT();
  const state = standing(title);
  return (
    <CardFrame
      focusKey={focusKey}
      variant={place}
      className={title.request.requestable ? undefined : 'card-quiet'}
      onClick={onOpen}
      onFocused={onFocused}
      art={
        <>
          <Artwork src={posterUrl(title, place)} title={title.title} />
          {state ? <CardPill place="corner" text={t(state.word)} /> : null}
        </>
      }
      caption={
        <>
          <span className="card-title" data-testid="card-title">
            {title.title}
          </span>
          <span className="card-sub card-sub-meta" data-testid="card-sub">
            {kindAndYear(title, t)}
          </span>
        </>
      }
    />
  );
}

/** What a `Row` or a `Grid` of such titles is drawn with; the same as long as the handlers are. */
export function useRequestCards(
  { onOpenDetail, onOpenRequest }: RequestCardHandlers,
  place: CardPlace = 'poster',
) {
  return useMemo(
    () => ({
      getKey: requestTitleKey,
      artUrl: (title: RequestTitle) => posterUrl(title, place),
      renderCard: (title: RequestTitle, { focusKey, onFocused }: CardContext) => (
        <RequestCard
          title={title}
          place={place}
          focusKey={focusKey}
          onFocused={onFocused}
          onOpen={() => openTitle(title, { onOpenDetail, onOpenRequest })}
        />
      ),
    }),
    [onOpenDetail, onOpenRequest, place],
  );
}

/** A season of a series that is not, or not all, in the library. */
export function SeasonCard({
  season,
  focusKey,
  onFocused,
  onOpen,
}: {
  season: RequestSeason;
  focusKey: string;
  onFocused: () => void;
  onOpen: () => void;
}) {
  const t = useT();
  const label = t('detail.season', { number: season.season_number });
  const tag = seasonTag(season);
  return (
    <CardFrame
      focusKey={focusKey}
      variant="poster"
      className="card-season"
      onClick={onOpen}
      onFocused={onFocused}
      art={
        <>
          <Artwork
            src={tmdbPicture(season.poster_path, 'poster', slotWidth(SEASON_CARD.width))}
            title={label}
          />
          {tag ? <CardPill place="corner" text={t(tag)} /> : null}
        </>
      }
      caption={
        <>
          <span className="card-title" data-testid="card-title">
            {label}
          </span>
          <span className="card-sub" data-testid="card-sub">
            {seasonFacts(season, t)}
          </span>
        </>
      }
    />
  );
}
