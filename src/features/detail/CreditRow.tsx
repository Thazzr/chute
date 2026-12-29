import { memo, useCallback } from 'react';
import {
  CAPTION_HEIGHT,
  CARD_GAP,
  CARD_SIZE,
  captionOffset,
  PersonCard,
  Row,
  type CardContext,
  type CardMetrics,
  type FocusIndexMemory,
} from '../../ui/media';
import type { PersonTarget } from '../person/personMemory';
import { type CreditEntry } from './credits';
import { initials } from './info';
import { DETAIL_INSET } from './layout';

const entryKey = (entry: CreditEntry) => entry.key;

/** The extra room before a group's first card: with the normal gap, 120 px for the marker. */
const leadSpace = (entry: CreditEntry) => (entry.divider === undefined ? 0 : 80);

/** Poster-sized cards, 40 px apart; a group boundary gets more room (`leadSpace`). */
const CREDIT_CARDS: CardMetrics = {
  ...CARD_SIZE.poster,
  captionOffset: captionOffset('poster'),
  captionHeight: CAPTION_HEIGHT,
  gap: CARD_GAP,
};

/**
 * A row of people: the "Cast & Crew" strip of a movie or series (directors, writers, cast, with a
 * rotated label in the wider gap before each later group), or the "Cast" row or the "Crew" row of a
 * season or an episode (each its own `rowId`, so each remembers its own card).
 * A card opens its person's page; a credit without a person id has none to open. The divider
 * belongs to the first card of its group, so it scrolls with the row and costs no card slot; it stands in the extra space `leadSpace` makes.
 */
export const CreditRow = memo(function CreditRow({
  rowId,
  title,
  entries,
  memory,
  onRowFocused,
  onOpenPerson,
}: {
  rowId: 'cast' | 'crew';
  title: string;
  entries: readonly CreditEntry[];
  memory: FocusIndexMemory;
  /** Any card got the focus (the page scrolls to this row). */
  onRowFocused: () => void;
  /** Left out where nobody has a page: the people of a title that is not in the library. */
  onOpenPerson?: (target: PersonTarget) => void;
}) {
  const renderCard = useCallback(
    (entry: CreditEntry, ctx: CardContext) => (
      <>
        {entry.divider === undefined ? null : (
          <span className="credit-divider" data-testid="credit-divider" aria-hidden="true">
            <span className="credit-divider-label">{entry.divider}</span>
          </span>
        )}
        <PersonCard
          name={entry.name}
          role={entry.subtitle}
          photo={entry.photo}
          thumbhash={entry.thumbhash}
          initials={initials(entry.name)}
          focusKey={ctx.focusKey}
          onFocused={ctx.onFocused}
          onOpen={() => {
            if (entry.personId)
              onOpenPerson?.({ personId: entry.personId, personName: entry.name });
          }}
        />
      </>
    ),
    [onOpenPerson],
  );
  return (
    <Row
      rowId={rowId}
      title={title}
      shape="poster"
      metrics={CREDIT_CARDS}
      items={entries}
      getKey={entryKey}
      memory={memory}
      inset={DETAIL_INSET}
      onRowFocused={onRowFocused}
      renderCard={renderCard}
      leadSpace={leadSpace}
    />
  );
});
