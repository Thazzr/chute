import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Play, Shuffle, X } from 'lucide-react';
import {
  FocusGroup,
  Focusable,
  SelfFocusing,
  getCurrentFocusKey,
  isInside,
  moveFocusTo,
  setFocus,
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
  rowFocusKey,
  useArtUrl,
  useEpisodeNaming,
  useMediaUrl,
  type CatalogItem,
  type CardContext,
} from '../../ui/media';
import { useSimilar } from '../../features/detail/queries';
import { useProfileSettingWriter } from '../../features/settings/profileSettingWriter';
import { useProfileSettings } from '../../features/settings/profileSettings';
import { episodeLine, episodeMetaParts } from './episodeLine';
import type { NextSource } from './nextSource';
import { useCountdown } from './useCountdown';
import { useOnDeck } from './useOnDeck';

export const END_CLOSE_KEY = 'player-end-close';
export const END_PLAY_KEY = 'player-end-play';
export const END_AUTOPLAY_KEY = 'player-end-autoplay';
export const END_PICK_KEY = 'player-end-pick';
export const END_STOP_KEY = 'player-end-stop';
export const END_BACK_KEY = 'player-end-back';
export const END_MINI_KEY = 'player-end-mini';
const END_SCREEN_KEY = 'player-end';
const ON_DECK_ROW = 'player-end-ondeck';
const SIMILAR_ROW = 'player-end-similar';
/**
 * The row's strip clips at both ends. Its first card starts this far inside the clip, so the focused
 * card's scale is not cut off; the style sheet shifts the row left by the same amount.
 */
const ROW_INSET = 12;
/**
 * Three cards of 264 px with 20 px between them are as wide as the mini player above them, 832 px
 * (the row has ROW_INSET of room on both sides); src/styles.css draws the same numbers.
 */
const ROW_CARDS = {
  width: 264,
  height: 149,
  captionOffset: 14,
  captionHeight: 78,
  gap: 20,
};
const ROW_VISIBLE_CARDS = 3;

const contentId = (item: CatalogItem) => item.content_id;

/** The ring is drawn in a 64 px box and shown at 40 px. */
const RING_RADIUS = 28;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

interface Props {
  /** The series that played; its own entries stay out of the On Deck row. */
  seriesId: string | undefined;
  /** What comes next, and where from. */
  source: NextSource;
  /** The stream has played to its end; before that it goes on in the mini player. */
  ended: boolean;
  /** The next title may start with nobody asking for it: the screen counts down to it. */
  startsByItself: boolean;
  /** What is left of the stream, while it plays. Must be stable. */
  secondsLeft(): number;
  /** OK on the mini player: back to the full picture. */
  onReturn(): void;
  /** Plays the next title: `automatic` from the countdown, else the viewer's start. */
  onPlayNext(automatic: boolean): void;
  /** OK on an On Deck or Coming Up card plays that item. */
  onPlayItem(item: CatalogItem): void;
  /** Only a series in episode order offers recommendations, even if a shuffle lost its controls. */
  onOpenSimilar?(item: CatalogItem): void;
  /** The X and Back: stops playback and leaves the player. */
  onClose(): void;
}

/**
 * The post-roll screen, like the web's "Up next" page on a wide screen, from the moment the
 * profile's "Show Next Up" names (or the end of the stream): on the left the finishing title in a
 * mini player (the picture itself, which the player shrinks; this screen only frames it and takes
 * its focus) with On Deck, Coming Up or More like this under it, on the right the next title with its
 * countdown and the auto-play switch. The countdown runs to the end of the stream (see
 * `useCountdown`), only when the next title may start by itself (`useStartsByItself`); moving the
 * focus does not stop it. What comes next is the source's: the series' next episode, or a shuffle's
 * pick, which adds Pick Another and Stop shuffling.
 */
export function EndScreen(props: Props) {
  const { seriesId, source, ended, startsByItself, secondsLeft } = props;
  const { onPlayNext, onPlayItem, onReturn, onClose } = props;
  const t = useT();
  const lang = useLanguage();
  const url = useMediaUrl();
  const autoPlay = useProfileSettingWriter('playback.auto_play_next');
  const { values } = useProfileSettings();
  const nameEpisode = useEpisodeNaming();
  const onDeck = useOnDeck(seriesId);
  const { next, settled, finished, shuffle } = source;
  const hasDeck = onDeck.items.length > 0;
  const openSimilar =
    !hasDeck && !onDeck.pending && settled && !next && seriesId ? props.onOpenSimilar : undefined;
  const similar = useSimilar(seriesId ?? '', openSimilar !== undefined);
  const recommendations = useMemo(() => {
    if (!openSimilar || !similar.isSuccess) return [];
    const seen = new Set([seriesId]);
    return similar.data.filter((item) => {
      const type = item.type.trim().toLowerCase();
      if ((type !== 'movie' && type !== 'series') || seen.has(item.content_id)) return false;
      seen.add(item.content_id);
      return true;
    });
  }, [openSimilar, similar.isSuccess, similar.data, seriesId]);
  const rowId = hasDeck ? ON_DECK_ROW : openSimilar ? SIMILAR_ROW : 'player-end-comingup';
  const items =
    hasDeck || onDeck.pending ? onDeck.items : openSimilar ? recommendations : source.comingUp;

  useBackHandler(onClose);

  // The remote's own keys: Play plays the next title, Stop leaves. OK and the arrows belong to
  // the focused control and the navigation.
  const playNext = useCallback(() => onPlayNext(false), [onPlayNext]);
  const hasNext = next !== null;
  // A layout effect: the player's controls let go of the keys in the commit that draws this screen.
  useLayoutEffect(() => {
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

  // The primary control takes the focus once it exists (what comes next may still be loading).
  // One task later: the navigation handles a key press asynchronously, and a press that was
  // under way as the screen opened must not land on it. A viewer who already moved to a control of
  // the screen while the list loaded keeps the focus there. The key from before the screen opened
  // is no such move: it still names the control on which the end screen of the title before was
  // left, and the navigation focuses the new one of that name.
  const [focusBefore] = useState(getCurrentFocusKey);
  const primary = !settled ? null : hasNext ? END_PLAY_KEY : END_BACK_KEY;
  useEffect(() => {
    if (primary === null) return undefined;
    const timer = setTimeout(() => {
      const focused = getCurrentFocusKey();
      if (focused === focusBefore || !isInside(focused, END_SCREEN_KEY)) void setFocus(primary);
    }, 0);
    return () => clearTimeout(timer);
  }, [primary, focusBefore]);

  // The mini player fades out and leaves the navigation when the stream ends; a focus that was on
  // it moves to the primary control.
  useEffect(() => {
    if (ended && primary !== null && getCurrentFocusKey() === END_MINI_KEY) void setFocus(primary);
  }, [ended, primary]);

  // The right column's rows of controls, each from left to right. A press towards one that is not
  // drawn (nothing follows, or that is not known yet) is dropped.
  const rows = [
    [END_CLOSE_KEY],
    [primary, ...(shuffle ? [END_PICK_KEY] : [])],
    [...(autoPlay.known ? [END_AUTOPLAY_KEY] : []), ...(shuffle ? [END_STOP_KEY] : [])],
  ];

  // Every press is decided here, but for Left and Right between two cards. In the left column Up on
  // the mini player and Down on a card name the place the focus is in, and it stays. A press towards
  // the card row is dropped when there is none.
  const mini = ended ? null : END_MINI_KEY;
  const deck = rowFocusKey(rowId);
  const arrows = (direction: ArrowDirection, fromKey: string) => {
    const at = rows.findIndex((keys) => keys.includes(fromKey));
    const row = rows[at];
    const column = row?.indexOf(fromKey) ?? 0;
    const target = row
      ? {
          up: rows[at - 1]?.[0],
          down: rows[at + 1]?.[0],
          left: row[column - 1] ?? mini ?? deck,
          right: row[column + 1],
        }
      : { up: mini, down: deck, left: null, right: primary };
    const to = target[direction];
    return to ? moveFocusTo(to) : true;
  };

  const heading =
    settled && !hasNext
      ? t('player.upNext.headingFinished')
      : t(shuffle ? 'player.shuffle.heading' : 'player.upNext.heading');
  const meta = next ? episodeMetaParts(next, lang, values['ui.date_format'], t, nameEpisode) : [];
  const episode = next?.episode ? episodeLine(next.episode, next, t, nameEpisode) : null;
  const title = episode ? episode.title : next?.title;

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
          {items?.length ? (
            <CardPrefsProvider readOverlays={hasDeck}>
              <EndRow rowId={rowId} items={items} onOpen={openSimilar ?? onPlayItem} />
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
            <div className="player-end-kicker">
              {shuffle ? (
                <p className="player-end-chip" data-testid="player-end-chip">
                  <Shuffle size={24} aria-hidden="true" />
                  <span>{t('player.shuffle.scope', { scope: shuffle.scopeTitle })}</span>
                </p>
              ) : null}
              <p className="player-end-heading">{heading}</p>
            </div>
            {!settled ? (
              <div className="player-end-next" role="status" data-testid="player-end-loading">
                <div className="player-end-still" aria-hidden="true" />
                <div className="player-end-info" aria-hidden="true">
                  <div className="player-end-ghost" />
                  <div className="player-end-ghost" />
                  <div className="player-end-ghost" />
                  <div className="player-end-ghost" />
                </div>
              </div>
            ) : next ? (
              <>
                <div className="player-end-next">
                  <div className="player-end-still" data-testid="player-end-still">
                    {next.picture.url ? (
                      <Artwork
                        src={url(next.picture.url)}
                        thumbhash={next.picture.thumbhash}
                        title={next.title}
                        protect={next.picture.protect}
                      />
                    ) : (
                      <span className="player-end-nostill">{t('player.upNext.noPreview')}</span>
                    )}
                  </div>
                  <div className="player-end-info">
                    {episode ? (
                      <p className="player-end-episode" data-testid="player-end-episode">
                        {next.series ? (
                          <>
                            <span className="player-end-series">{next.series}</span>
                            <span className="player-end-dot" aria-hidden="true" />
                          </>
                        ) : null}
                        <span className="player-end-code" data-testid="player-end-code">
                          {episode.code}
                        </span>
                      </p>
                    ) : null}
                    {title ? (
                      <p className="player-end-title" data-testid="player-end-title">
                        {title}
                      </p>
                    ) : null}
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
                    {next.overview ? (
                      <p className="player-end-overview" data-testid="player-end-overview">
                        {next.overview}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="player-end-actions" data-pair={shuffle !== undefined}>
                  <Focusable
                    focusKey={END_PLAY_KEY}
                    className="player-end-play"
                    data-testid="player-end-play"
                    onClick={playNext}
                  >
                    <Play size={36} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                    {t(shuffle ? 'player.shuffle.playNext' : 'player.upNext.playNext')}
                  </Focusable>
                  {shuffle ? (
                    <Focusable
                      focusKey={END_PICK_KEY}
                      className="player-end-play player-end-pick"
                      data-testid="player-end-pick"
                      onClick={shuffle.pickAnother}
                    >
                      <Shuffle size={32} aria-hidden="true" />
                      {t('player.shuffle.pickAnother')}
                    </Focusable>
                  ) : null}
                </div>
                {shuffle?.problem ? (
                  <p className="player-end-problem" role="alert">
                    {shuffle.problem}
                  </p>
                ) : null}
                <div className="player-end-status">
                  {startsByItself ? (
                    // Another next title starts another count.
                    <Countdown
                      key={next.contentId}
                      ended={ended}
                      secondsLeft={secondsLeft}
                      onDone={() => onPlayNext(true)}
                    />
                  ) : null}
                </div>
                <div className="player-end-options">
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
                  {shuffle ? (
                    <Focusable
                      focusKey={END_STOP_KEY}
                      className="player-end-switch"
                      data-testid="player-end-stop"
                      onClick={shuffle.stop}
                    >
                      {t('player.shuffle.stop')}
                    </Focusable>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="player-end-finished" data-testid="player-end-finished">
                <p className="player-end-title">
                  {finished
                    ? t('player.upNext.finishedSeries', { series: finished })
                    : t('player.upNext.endOfPlayback')}
                </p>
                <p className="player-end-meta" data-testid="player-end-hint">
                  {t(hasDeck ? 'player.upNext.noMoreEpisodesPick' : 'player.upNext.noMoreEpisodes')}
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
          </div>
        </FocusGroup>
      </div>
    </SelfFocusing>
  );
}

/** All three rows use the same wide cards and read preferences under their provider. */
function EndRow({
  rowId,
  items,
  onOpen,
}: {
  rowId: string;
  items: readonly CatalogItem[];
  onOpen(item: CatalogItem): void;
}) {
  const t = useT();
  const artUrl = useArtUrl('landscape');
  const similar = rowId === SIMILAR_ROW;
  const renderCard = useCallback(
    (item: CatalogItem, ctx: CardContext) => (
      <LandscapeCard
        item={item}
        focusKey={ctx.focusKey}
        onFocused={ctx.onFocused}
        onOpen={onOpen}
        onPlay={similar ? undefined : onOpen}
        subtitle={similar ? [item.year, item.genres?.[0]].filter(Boolean).join(' · ') : undefined}
        onDeck
      />
    ),
    [onOpen, similar],
  );
  return (
    <div
      className="player-end-row"
      data-testid={rowId}
      onKeyDown={(event) => {
        // Play belongs to the card, never to the featured title while the row has focus.
        if (getPlatform().mapKey(event.nativeEvent) === 'play') event.stopPropagation();
      }}
    >
      <Row
        rowId={rowId}
        title={t(
          similar
            ? 'detail.similar'
            : rowId === ON_DECK_ROW
              ? 'player.upNext.onDeck'
              : 'player.upNext.comingUp',
        )}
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

/** What happens if the viewer does nothing: the seconds until the next title starts. */
function Countdown(props: { ended: boolean; secondsLeft(): number; onDone(): void }) {
  const t = useT();
  const count = useCountdown(props.ended, props.secondsLeft, props.onDone);
  if (count === null) return null;
  return (
    <div className="player-end-countdown" data-testid="player-end-countdown">
      <svg
        width="40"
        height="40"
        viewBox="0 0 64 64"
        className="player-end-ring"
        aria-hidden="true"
      >
        <circle cx="32" cy="32" r={RING_RADIUS} className="player-end-ring-track" />
        <circle
          cx="32"
          cy="32"
          r={RING_RADIUS}
          className="player-end-ring-fill"
          data-testid="player-end-ring"
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={RING_LENGTH * (1 - count.seconds / count.total)}
        />
      </svg>
      <span className="player-end-startsin" data-testid="player-end-startsin">
        {t('player.upNext.startsIn', { seconds: count.seconds })}
      </span>
    </div>
  );
}
