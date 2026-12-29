import { memo, useCallback } from 'react';
import { useSilo } from '../../app/SiloContext';
import { useT } from '../../i18n';
import {
  Artwork,
  CardFrame,
  CardPill,
  Row,
  titleCountText,
  useMediaUrl,
  type CardContext,
  type CatalogRowProps,
  type SectionCollection,
} from '../../ui/media';
import { useProfiles } from '../profiles/queries';

/** A library's collection and a personal one could share an id. */
const collectionKey = (card: SectionCollection) => `${card.source}:${card.id}`;

export interface CollectionRowProps extends Pick<
  CatalogRowProps,
  'rowId' | 'title' | 'memory' | 'mounted' | 'prefetchRow' | 'rowIndex' | 'onRowFocused'
> {
  collections: readonly SectionCollection[];
  /** Both must be stable, as the handlers of `CatalogRow`. */
  onOpen: (collection: SectionCollection) => void;
  onCardFocused?: (collection: SectionCollection) => void;
}

/**
 * A row of collections among the rows of Home or of a library, as posters of the usual size: the
 * number of titles in the corner, the name under it, and for a personal collection who made it. Its
 * collections are the whole row, so it has no "Explore all". Memoised like `CatalogRow`.
 */
export const CollectionRow = memo(function CollectionRow({
  collections,
  rowIndex,
  onOpen,
  onRowFocused,
  onCardFocused,
  ...row
}: CollectionRowProps) {
  const t = useT();
  const url = useMediaUrl();
  const { session } = useSilo();
  const profileId = session.get()?.profileId;
  const profiles = useProfiles().data;
  const artUrl = useCallback((card: SectionCollection) => url(card.poster_url), [url]);
  const rowFocused = useCallback(() => onRowFocused(rowIndex), [onRowFocused, rowIndex]);
  const renderCard = useCallback(
    (card: SectionCollection, { focusKey, onFocused }: CardContext) => {
      // Another profile's collection names it, once the list of profiles is known.
      const maker = profiles?.find(
        ({ id }) => id === card.creator_profile_id && id !== profileId,
      )?.name;
      const personal = maker
        ? t('library.collection.by', { name: maker })
        : t('library.collection.personal');
      const byline = card.source === 'user' ? personal : null;
      return (
        <CardFrame
          focusKey={focusKey}
          variant="poster"
          label={[card.title, titleCountText(card.item_count, t), byline]
            .filter(Boolean)
            .join(', ')}
          onClick={() => onOpen(card)}
          onFocused={onFocused}
          art={
            <>
              <Artwork
                src={url(card.poster_url)}
                thumbhash={card.poster_thumbhash}
                title={card.title}
              />
              <CardPill place="end" text={String(card.item_count)} />
            </>
          }
          caption={
            <>
              <span className="card-title" data-testid="card-title">
                {card.title}
              </span>
              {byline ? (
                <span className="card-sub" data-testid="card-sub">
                  {byline}
                </span>
              ) : null}
            </>
          }
        />
      );
    },
    [onOpen, profileId, profiles, t, url],
  );
  return (
    <Row
      {...row}
      shape="poster"
      items={collections}
      getKey={collectionKey}
      artUrl={artUrl}
      onRowFocused={rowFocused}
      onCardFocused={onCardFocused}
      renderCard={renderCard}
    />
  );
});
