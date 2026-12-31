import { memo, type KeyboardEventHandler, type ReactNode } from 'react';
import { Focusable, useFocusHeir } from '../../app/nav';
import { onPlayKey } from '../../features/detail/playKey';
import { playTarget } from '../../features/home/openItem';
import { useT } from '../../i18n';
import { Artwork } from './Artwork';
import type { BadgePosition } from './badges';
import { CardBadges, ItemWatchStatus } from './CardBadges';
import {
  boxSetCaption,
  cardSubtitle,
  cardTitle,
  filmCountText,
  landscapeArt,
  posterArt,
  watchedFraction,
  onDeckCaption,
  wideCaption,
  type CatalogBoxSet,
  type CatalogItem,
} from './cardInfo';
import type { CardShape } from './layout';
import { PlayDisc } from './PlayDisc';
import { useNameEpisode, useSpoilerSettings } from './CardPrefs';
import { protectsCardArt } from './spoilers';
import { useMediaUrl } from './useMediaUrl';

export interface CardProps {
  item: CatalogItem;
  /** Must be stable: focus memory finds the card by it. */
  focusKey: string;
  onOpen: (item: CatalogItem) => void;
  /** The remote's Play key on the card, and a click on its play disc; without it there is neither. */
  onPlay?: (item: CatalogItem) => void;
  /** OK held down on the card, or the yellow key; without it OK opens on key-down. */
  onHold?: (item: CatalogItem) => void;
  onFocused?: () => void;
  autoFocus?: boolean;
}

export interface FrameProps {
  focusKey: string;
  variant: 'poster' | 'landscape' | 'person' | 'grid';
  /** Extra class on the card, for a caption taller than the two lines the cards share. */
  className?: string;
  label?: string;
  onClick: () => void;
  onHold?: () => void;
  onFocused?: () => void;
  /** Keys the card handles itself (the remote's Play key plays the card). */
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  /** With it the card shows a play disc under the pointer, and a click on the disc calls this. */
  onPlayDisc?: () => void;
  autoFocus?: boolean;
  art: ReactNode;
  caption?: ReactNode;
}

/**
 * The focusable shell every card shares: a picture box with the focus ring and the shadow (both
 * only fade in, the scale is a transform) and a caption of two or three lines below it. Focus
 * changes only the caption's colour, never its size, so a truncated title does not reflow. A card
 * that leaves its list while it has the focus hands it to the card that takes its place.
 */
export function CardFrame({
  focusKey,
  variant,
  className,
  label,
  onClick,
  onHold,
  onFocused,
  onKeyDown,
  onPlayDisc,
  autoFocus,
  art,
  caption,
}: FrameProps) {
  const noteFocus = useFocusHeir(focusKey);
  return (
    <Focusable
      focusKey={focusKey}
      autoFocus={autoFocus}
      className={`card card-${variant}${className ? ` ${className}` : ''}`}
      aria-label={label}
      onClick={onClick}
      onHold={onHold}
      onFocused={() => {
        noteFocus();
        onFocused?.();
      }}
      onKeyDown={onKeyDown}
    >
      <span className="card-art">
        {art}
        <span className="card-shadow" aria-hidden="true" />
        <span className="card-ring" aria-hidden="true" />
        {onPlayDisc ? <PlayDisc focusKey={focusKey} onPlay={onPlayDisc} /> : null}
      </span>
      {caption ? <span className="card-caption">{caption}</span> : null}
    </Focusable>
  );
}

/** The caption of a poster card: the title and, in the web's meta style, the year line. */
function PosterCaption({ item, subtitle }: { item: CatalogItem; subtitle?: string }) {
  const t = useT();
  const nameEpisode = useNameEpisode();
  return (
    <>
      <span className="card-title" data-testid="card-title">
        {cardTitle(item)}
      </span>
      <span className="card-sub card-sub-meta" data-testid="card-sub">
        {subtitle ?? cardSubtitle(item, t, nameEpisode)}
      </span>
    </>
  );
}

/** The caption of a wide card: the title, "Season 4 Episode 7 • Title", then the time left. */
function WideCaption({
  item,
  onDeck,
  subtitle,
}: {
  item: CatalogItem;
  onDeck: boolean;
  subtitle?: string;
}) {
  const t = useT();
  const nameEpisode = useNameEpisode();
  const { episode, status } =
    subtitle === undefined
      ? (onDeck ? onDeckCaption : wideCaption)(item, t, nameEpisode)
      : { episode: null, status: subtitle };
  return (
    <>
      <span className="card-title" data-testid="card-title">
        {cardTitle(item)}
      </span>
      {episode ? (
        <span className="card-sub" data-testid="card-episode">
          {episode}
        </span>
      ) : null}
      {status ? (
        <span className="card-sub" data-testid="card-status">
          {status}
        </span>
      ) : null}
    </>
  );
}

/** The current card keeps the bottom edge for its marker: both bottom stacks give way to it. */
const CURRENT_WITHOUT: readonly BadgePosition[] = ['bottom-left', 'bottom-right'];

/**
 * A poster card: 185x278 in rows, 260x390 in browse grids. The cards are memoised: a focus move
 * redraws nothing in a card (the ring is CSS), so rows and grids skip the ones that did not change.
 */
export const PosterCard = memo(function PosterCard({
  item,
  focusKey,
  onOpen,
  onPlay,
  onHold,
  onFocused,
  autoFocus,
  grid = false,
  current,
  subtitle,
}: CardProps & { grid?: boolean; current?: string; subtitle?: string }) {
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const art = posterArt(item);
  const play = onPlay ? () => onPlay(item) : undefined;
  return (
    <CardFrame
      focusKey={focusKey}
      variant={grid ? 'grid' : 'poster'}
      onClick={() => onOpen(item)}
      onHold={onHold ? () => onHold(item) : undefined}
      onKeyDown={play ? onPlayKey(play) : undefined}
      onPlayDisc={playTarget(item) ? play : undefined}
      onFocused={onFocused}
      autoFocus={autoFocus}
      art={
        <>
          <Artwork
            src={url(art.url)}
            thumbhash={art.thumbhash}
            title={cardTitle(item)}
            protect={protectsCardArt(item, 'poster', spoilers)}
          />
          {current ? <span className="card-current-ring" aria-hidden="true" /> : null}
          {current ? <CardPill place="foot" text={current} /> : null}
          <CardBadges item={item} without={current ? CURRENT_WITHOUT : undefined} />
          <ItemWatchStatus item={item} />
        </>
      }
      caption={<PosterCaption item={item} subtitle={subtitle} />}
    />
  );
});

/**
 * A small label on the picture of a card: top left ("start"), top right ("corner"), bottom right
 * ("end") or centred at the foot ("foot").
 */
export function CardPill({
  place,
  text,
}: {
  place: 'start' | 'corner' | 'end' | 'foot';
  text: string;
}) {
  return (
    <span className={`card-pill card-pill-${place}`} data-testid={`card-pill-${place}`}>
      {text}
    </span>
  );
}

/**
 * A box set: a poster card with a "BOX SET" pill top left and the film count bottom right. The
 * caption says how far the profile got once a film is played, else the years, else the count.
 */
export const BoxSetCard = memo(function BoxSetCard({
  boxSet,
  focusKey,
  onOpen,
  onFocused,
  autoFocus,
  grid = false,
}: {
  boxSet: CatalogBoxSet;
  focusKey: string;
  onOpen: (boxSet: CatalogBoxSet) => void;
  onFocused?: () => void;
  autoFocus?: boolean;
  grid?: boolean;
}) {
  const t = useT();
  const url = useMediaUrl();
  const caption = boxSetCaption(boxSet, t);
  return (
    <CardFrame
      focusKey={focusKey}
      variant={grid ? 'grid' : 'poster'}
      label={`${caption.title}, ${caption.sub}`}
      onClick={() => onOpen(boxSet)}
      onFocused={onFocused}
      autoFocus={autoFocus}
      art={
        <>
          <Artwork
            src={url(boxSet.poster_url)}
            thumbhash={boxSet.poster_thumbhash}
            title={boxSet.title}
          />
          <CardPill place="start" text={t('boxset.badge')} />
          <CardPill place="end" text={filmCountText(boxSet.movie_count, t)} />
        </>
      }
      caption={
        <>
          <span className="card-title" data-testid="card-title">
            {caption.title}
          </span>
          <span className="card-sub" data-testid="card-sub">
            {caption.sub}
          </span>
        </>
      }
    />
  );
});

/**
 * A wide card, 315x177, for Continue Watching and Next Up: a progress bar along the bottom edge
 * shows how far the profile got, and three lines under it say what it is and how much is left.
 * `onDeck` is the end screen's version: no badges and no watch state on the picture, and the lines
 * in the web's On Deck wording. Recommendations supply a subtitle in place of playback progress.
 */
export const LandscapeCard = memo(function LandscapeCard({
  item,
  focusKey,
  onOpen,
  onPlay,
  onHold,
  onFocused,
  autoFocus,
  onDeck = false,
  subtitle,
}: CardProps & { onDeck?: boolean; subtitle?: string }) {
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const art = landscapeArt(item);
  const play = onPlay ? () => onPlay(item) : undefined;
  const fraction = subtitle === undefined ? watchedFraction(item) : null;
  return (
    <CardFrame
      focusKey={focusKey}
      variant="landscape"
      onClick={() => onOpen(item)}
      onHold={onHold ? () => onHold(item) : undefined}
      onKeyDown={play ? onPlayKey(play) : undefined}
      onPlayDisc={!onDeck && playTarget(item) ? play : undefined}
      onFocused={onFocused}
      autoFocus={autoFocus}
      art={
        <>
          <Artwork
            src={url(art.url)}
            thumbhash={art.thumbhash}
            title={cardTitle(item)}
            protect={protectsCardArt(item, 'landscape', spoilers)}
          />
          {onDeck ? null : <CardBadges item={item} raised={fraction !== null} />}
          {onDeck ? null : <ItemWatchStatus item={item} />}
          {fraction !== null ? (
            <span className="card-progress" aria-hidden="true">
              <span
                className="card-progress-fill"
                data-testid="card-progress"
                style={{ width: `${Math.round(fraction * 1000) / 10}%` }}
              />
            </span>
          ) : null}
        </>
      }
      caption={<WideCaption item={item} onDeck={onDeck} subtitle={subtitle} />}
    />
  );
});

/** The last card of a row: opens the row's full grid. Same shape as its neighbours, no artwork. */
export const ExploreAllCard = memo(function ExploreAllCard({
  shape,
  rowTitle,
  focusKey,
  onOpen,
  onFocused,
}: {
  shape: CardShape;
  rowTitle: string;
  focusKey: string;
  onOpen: () => void;
  onFocused?: () => void;
}) {
  const t = useT();
  return (
    <CardFrame
      focusKey={focusKey}
      variant={shape}
      label={t('home.exploreAllOf', { title: rowTitle })}
      onClick={onOpen}
      onFocused={onFocused}
      art={
        <span className="art art-explore" data-testid="explore-all-art">
          <span className="explore-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="30" height="30">
              <path
                d="M5 12h13M13 6l6 6-6 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="explore-label">{t('home.exploreAll')}</span>
        </span>
      }
    />
  );
});

/**
 * A person of the cast: the portrait on a poster-sized card with the name over the character.
 * Without a photo (or when it fails) the card shows the initials on a tile.
 */
export const PersonCard = memo(function PersonCard({
  name,
  role,
  photo,
  thumbhash,
  initials,
  focusKey,
  onOpen,
  onFocused,
  compact = false,
}: {
  name: string;
  role?: string;
  photo?: string;
  thumbhash?: string;
  initials: string;
  focusKey: string;
  onOpen: () => void;
  onFocused?: () => void;
  /** A round portrait with the name under it, for a row that has little room (Search). */
  compact?: boolean;
}) {
  const url = useMediaUrl();
  return (
    <CardFrame
      focusKey={focusKey}
      variant={compact ? 'person' : 'poster'}
      label={role ? `${name}, ${role}` : name}
      onClick={onOpen}
      onFocused={onFocused}
      art={<Artwork src={url(photo)} thumbhash={thumbhash} title={initials} />}
      caption={
        <>
          <span className="card-title" data-testid="card-title">
            {name}
          </span>
          <span className="card-sub" data-testid="card-sub">
            {role ?? ''}
          </span>
        </>
      }
    />
  );
});
