import { Fragment, useCallback, useEffect } from 'react';
import { Play, X } from 'lucide-react';
import {
  FocusGroup,
  Focusable,
  SelfFocusing,
  getCurrentFocusKey,
  isInside,
  moveFocusTo,
  setFocus,
  stackArrows,
  useBackHandler,
  type ArrowDirection,
} from '../../app/nav';
import { useLanguage, useT } from '../../i18n';
import { getPlatform } from '../../platform';
import {
  Artwork,
  CardPrefsProvider,
  LandscapeCard,
  Row,
  RowSkeleton,
  cardFocusKey,
  protectsEpisodeOverview,
  protectsEpisodeStill,
  rowFocusKey,
  useArtUrl,
  useMediaUrl,
  type CatalogItem,
  type CardContext,
} from '../../ui/media';
import { useProfileSettingWriter } from '../../features/settings/profileSettingWriter';
import { useProfileSettings } from '../../features/settings/profileSettings';
import type { EpisodeRef } from '../episodes/neighbours';
import type { EpisodeNeighbours } from '../episodes/useEpisodeNeighbours';
import { episodeLine, episodeMetaParts } from './episodeLine';
import { isStillWatchingGated } from './stillWatching';
import { useCountdown } from './useCountdown';
import { useOnDeck } from './useOnDeck';

/** Seconds the end screen counts down, once the stream has ended, before the next episode starts. */
const UP_NEXT_SECONDS = 10;

export const END_CLOSE_KEY = 'player-end-close';
export const END_PLAY_KEY = 'player-end-play';
export const END_AUTOPLAY_KEY = 'player-end-autoplay';
export const END_BACK_KEY = 'player-end-back';
export const END_MINI_KEY = 'player-end-mini';
const END_SCREEN_KEY = 'player-end';
const ON_DECK_ROW = 'player-end-ondeck';
/**
 * The row sits in a column that clips at its right edge. Its first card starts this far inside the
 * clip, so the focused card's scale and ring are not cut off; the style sheet shifts the row left
 * by the same amount.
 */
const ROW_INSET = 12;
/**
 * Three cards of 204 px with 14 px between them fill the column's 640 px (the row has ROW_INSET of
 * room on both sides); src/styles.css draws the same numbers.
 */
const ROW_CARDS = {
  width: 204,
  height: 115,
  captionOffset: 14,
  captionHeight: 78,
  gap: 14,
};
const ROW_VISIBLE_CARDS = 3;

const contentId = (item: CatalogItem) => item.content_id;

/** The ring is drawn in a 64 px box and shown at 40 px. */
const RING_RADIUS = 28;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

interface Props {
  /** The series the episode belongs to; its own entries stay out of the On Deck row. */
  seriesId: string | undefined;
  seriesTitle: string | undefined;
  neighbours: EpisodeNeighbours;
  /** The stream has played to its end; before that the screen waits for the credits. */
  ended: boolean;
  /** OK on the mini player: back to the full picture. */
  onReturn(): void;
  /** Plays the next episode: `automatic` from the countdown, else the viewer's start. */
  onPlayNext(automatic: boolean): void;
  /** OK on a card of the On Deck row: resumes that item. */
  onPlayItem(item: CatalogItem): void;
  /** The X and Back: stops playback and leaves the player. */
  onClose(): void;
}

/**
 * The post-roll screen, like the web's "Up next" page on a wide screen: from the moment the
 * profile's "Show Next Up" names (or the end of the stream), a column with the next episode, Play
 * now with its countdown, the auto-play switch and the On Deck row, and beside it the finishing
 * episode in a mini player (the picture itself, which the player shrinks; this screen only frames
 * it and takes its focus). The countdown runs only after the stream has ended, and only with
 * auto-play on and the still-watching gate open; moving the focus
 * does not stop it.
 */
export function EndScreen(props: Props) {
  const { seriesId, seriesTitle, neighbours, ended, onPlayNext, onPlayItem, onReturn, onClose } =
    props;
  const t = useT();
  const lang = useLanguage();
  const url = useMediaUrl();
  const autoPlay = useProfileSettingWriter('playback.auto_play_next');
  const { values } = useProfileSettings();
  const onDeck = useOnDeck(seriesId);
  const { next, nextEntry, settled } = neighbours;

  useBackHandler(onClose);

  // Past the still-watching limit the screen stays up without a countdown.
  const armed = autoPlay.value && !isStillWatchingGated();
  const counting = ended && armed && next !== null;
  const seconds = useCountdown(counting, UP_NEXT_SECONDS, () => onPlayNext(true));

  // The remote's own keys: Play plays the next episode, Stop leaves. OK and the arrows belong to
  // the focused control and the navigation.
  const playNext = useCallback(() => onPlayNext(false), [onPlayNext]);
  const hasNext = next !== null;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = getPlatform().mapKey(e);
      if (key === 'play' && hasNext) {
        e.preventDefault();
        playNext();
      } else if (key === 'stop') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasNext, playNext, onClose]);

  // The primary control takes the focus once it exists (the season list may still be loading).
  // One task later: the navigation handles a key press asynchronously, and a press that was
  // under way as the screen opened must not land on it. A viewer who already moved to a control of
  // the screen while the list loaded keeps the focus there.
  const primary = !settled ? null : hasNext ? END_PLAY_KEY : END_BACK_KEY;
  useEffect(() => {
    if (primary === null) return undefined;
    const timer = setTimeout(() => {
      if (!isInside(getCurrentFocusKey(), END_SCREEN_KEY)) void setFocus(primary);
    }, 0);
    return () => clearTimeout(timer);
  }, [primary]);

  // The mini player fades out and leaves the navigation when the stream ends; a focus that was on
  // it moves to the primary control.
  useEffect(() => {
    if (ended && primary !== null && getCurrentFocusKey() === END_MINI_KEY) void setFocus(primary);
  }, [ended, primary]);

  const stops = [
    END_CLOSE_KEY,
    ...(primary === null ? [] : [primary]),
    ...(hasNext && autoPlay.known ? [END_AUTOPLAY_KEY] : []),
    ...(onDeck.items.length > 0 ? [rowFocusKey(ON_DECK_ROW)] : []),
  ];

  // Left from the column goes to the mini player (from the controls and from the first On Deck
  // card), Right goes back. Up and Down have nowhere to go from it.
  const firstDeck = onDeck.items[0];
  const firstDeckKey =
    firstDeck === undefined ? null : cardFocusKey(ON_DECK_ROW, contentId(firstDeck));
  const stack = stackArrows(stops);
  const arrows = (direction: ArrowDirection, fromKey: string) => {
    if (fromKey === END_MINI_KEY) {
      if (direction === 'right' && primary !== null) moveFocusTo(primary);
      return true;
    }
    const toMini =
      direction === 'left' &&
      (fromKey === primary || fromKey === END_AUTOPLAY_KEY || fromKey === firstDeckKey);
    return toMini ? moveFocusTo(END_MINI_KEY) : stack(direction, fromKey);
  };

  const spoilers = {
    images: values['catalog.hide_unwatched_episode_images'],
    overviews: values['catalog.hide_unwatched_episode_overviews'],
  };
  const heading =
    settled && !hasNext ? t('player.upNext.headingFinished') : t('player.upNext.heading');
  const meta = nextEntry ? episodeMetaParts(nextEntry, lang, values['ui.date_format'], t) : [];

  return (
    <SelfFocusing>
      <div
        className="player-end"
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        data-testid="player-end"
      >
        <FocusGroup focusKey={END_SCREEN_KEY} boundary className="player-end-body" onArrow={arrows}>
          <Focusable
            focusKey={END_MINI_KEY}
            className="player-end-mini"
            disabled={ended}
            data-ended={ended}
            data-testid="player-end-mini"
            onClick={onReturn}
          >
            <span className="player-end-mini-caption">{t('player.upNext.stillPlaying')}</span>
          </Focusable>
          <Focusable
            focusKey={END_CLOSE_KEY}
            className="player-end-close"
            aria-label={t('player.upNext.close')}
            data-testid="player-end-close"
            onClick={onClose}
          >
            <X size={36} aria-hidden="true" />
          </Focusable>
          <div className="player-end-column">
            <p className="player-end-heading">{heading}</p>
            {!settled ? (
              <div className="player-end-next" role="status" data-testid="player-end-loading">
                <div className="player-end-still" aria-hidden="true" />
                <div className="player-end-info" aria-hidden="true">
                  <div className="player-end-ghost" />
                  <div className="player-end-ghost" />
                  <div className="player-end-ghost" />
                </div>
              </div>
            ) : next ? (
              <>
                <div className="player-end-next">
                  <div className="player-end-still" data-testid="player-end-still">
                    {nextEntry?.still_url ? (
                      <Artwork
                        src={url(nextEntry.still_url)}
                        thumbhash={nextEntry.still_thumbhash}
                        title={next.title}
                        protect={protectsEpisodeStill(nextEntry, spoilers)}
                      />
                    ) : (
                      <span className="player-end-nostill">{t('player.upNext.noPreview')}</span>
                    )}
                  </div>
                  <div className="player-end-info">
                    {seriesTitle ? (
                      <p className="player-end-series" data-testid="player-end-series">
                        {seriesTitle}
                      </p>
                    ) : null}
                    <EpisodeName episode={next} />
                    {meta.length > 0 ? (
                      <p className="player-end-meta" data-testid="player-end-meta">
                        {meta.map((part, index) => (
                          <Fragment key={index}>
                            {index > 0 ? (
                              <span className="player-end-dot" aria-hidden="true" />
                            ) : null}
                            {part}
                          </Fragment>
                        ))}
                      </p>
                    ) : null}
                    {nextEntry?.overview && !protectsEpisodeOverview(nextEntry, spoilers) ? (
                      <p className="player-end-overview" data-testid="player-end-overview">
                        {nextEntry.overview}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="player-end-actions">
                  <Focusable
                    focusKey={END_PLAY_KEY}
                    className="player-end-play"
                    data-testid="player-end-play"
                    onClick={playNext}
                  >
                    <Play size={36} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                    {t('player.upNext.playNext')}
                  </Focusable>
                  {armed ? (
                    <div className="player-end-countdown" data-testid="player-end-countdown">
                      {ended ? (
                        <>
                          <svg
                            width="40"
                            height="40"
                            viewBox="0 0 64 64"
                            className="player-end-ring"
                            aria-hidden="true"
                          >
                            <circle
                              cx="32"
                              cy="32"
                              r={RING_RADIUS}
                              className="player-end-ring-track"
                            />
                            <circle
                              cx="32"
                              cy="32"
                              r={RING_RADIUS}
                              className="player-end-ring-fill"
                              data-testid="player-end-ring"
                              strokeDasharray={RING_LENGTH}
                              strokeDashoffset={RING_LENGTH * (1 - seconds / UP_NEXT_SECONDS)}
                            />
                          </svg>
                          <span className="player-end-startsin" data-testid="player-end-startsin">
                            {t('player.upNext.startsIn', { seconds })}
                          </span>
                        </>
                      ) : (
                        <span className="player-end-note" data-testid="player-end-waits">
                          {t('player.upNext.startsAfterCredits')}
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
                {autoPlay.known ? (
                  <Focusable
                    focusKey={END_AUTOPLAY_KEY}
                    className="player-end-switch"
                    role="switch"
                    aria-checked={autoPlay.value}
                    data-testid="player-end-autoplay"
                    onClick={() => void autoPlay.save(!autoPlay.value)}
                  >
                    {t('player.upNext.autoplay')}
                    <span className="player-end-switch-track" aria-hidden="true">
                      <span className="player-end-switch-knob" />
                    </span>
                  </Focusable>
                ) : null}
              </>
            ) : (
              <div className="player-end-finished" data-testid="player-end-finished">
                <p className="player-end-series">
                  {seriesTitle
                    ? t('player.upNext.finishedSeries', { series: seriesTitle })
                    : t('player.upNext.endOfPlayback')}
                </p>
                <p className="player-end-meta" data-testid="player-end-hint">
                  {t(
                    onDeck.items.length > 0
                      ? 'player.upNext.noMoreEpisodesPick'
                      : 'player.upNext.noMoreEpisodes',
                  )}
                </p>
                <Focusable
                  focusKey={END_BACK_KEY}
                  className="player-end-play"
                  data-testid="player-end-back"
                  onClick={onClose}
                >
                  {t('player.back')}
                </Focusable>
              </div>
            )}
            {onDeck.items.length > 0 ? (
              <CardPrefsProvider>
                <OnDeckRow items={onDeck.items} onPlayItem={onPlayItem} />
              </CardPrefsProvider>
            ) : onDeck.pending ? (
              <div className="player-end-row">
                <RowSkeleton
                  shape="landscape"
                  metrics={ROW_CARDS}
                  inset={ROW_INSET}
                  visibleCards={ROW_VISIBLE_CARDS}
                />
              </div>
            ) : null}
          </div>
        </FocusGroup>
      </div>
    </SelfFocusing>
  );
}

/** The wide cards of what is in progress; they read the card preferences, so this sits under their provider. */
function OnDeckRow({
  items,
  onPlayItem,
}: {
  items: readonly CatalogItem[];
  onPlayItem(item: CatalogItem): void;
}) {
  const t = useT();
  const artUrl = useArtUrl('landscape');
  const renderCard = useCallback(
    (item: CatalogItem, ctx: CardContext) => (
      <LandscapeCard
        item={item}
        focusKey={ctx.focusKey}
        onFocused={ctx.onFocused}
        onOpen={onPlayItem}
        onPlay={onPlayItem}
        onDeck
      />
    ),
    [onPlayItem],
  );
  return (
    <div className="player-end-row" data-testid="player-end-ondeck">
      <Row
        rowId={ON_DECK_ROW}
        title={t('player.upNext.onDeck')}
        shape="landscape"
        metrics={ROW_CARDS}
        visibleCards={ROW_VISIBLE_CARDS}
        items={items}
        getKey={contentId}
        renderCard={renderCard}
        artUrl={artUrl}
        inset={ROW_INSET}
      />
    </div>
  );
}

/** The next episode's name: the code, dimmed, a dot, and the title in bold; the code alone without a title. */
function EpisodeName({ episode }: { episode: EpisodeRef }) {
  const t = useT();
  const { code, title } = episodeLine(episode, t);
  return (
    <p className="player-end-episode" data-testid="player-end-episode">
      <span className="player-end-code" data-testid="player-end-code">
        {code}
      </span>
      {title ? (
        <>
          <span className="player-end-dot" aria-hidden="true" />
          <span className="player-end-title" data-testid="player-end-title">
            {title}
          </span>
        </>
      ) : null}
    </p>
  );
}
