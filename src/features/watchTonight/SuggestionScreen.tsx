import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Info, Play } from 'lucide-react';
import { setFocus } from '../../app/nav';
import { useNotify } from '../../app/notice';
import { Button } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import { resumePoint } from '../../playback/resume';
import {
  cardTitle,
  heroProtection,
  isEpisode,
  prefetchImage,
  useMediaUrl,
  useNameEpisode,
  useSpoilerSettings,
} from '../../ui/media';
import { BackdropLayer } from '../detail/DetailHero';
import { runtimeChip } from '../detail/info';
import { useSlideArt } from '../home/Carousel';
import { openItem, playCard } from '../home/openItem';
import type { ItemHandlers } from '../home/useItemOpener';
import { useProfileSetting } from '../settings/profileSettings';
import { useWatchTonightCards, type WatchTonightCard, type WatchTonightMode } from './queries';
import type { WatchTonightMemory } from './watchTonightMemory';

const PLAY_KEY = 'suggestion-play';
const MAX_GENRES = 3;

const SOURCE_LABELS: Record<WatchTonightCard['watch_tonight_source'], MessageKey> = {
  continue_watching: 'watchTonight.source.continueWatching',
  next_up: 'watchTonight.source.nextUp',
  recommendation: 'watchTonight.source.recommended',
};

/** The title's logo when it has one and the profile wants logos, else its name. */
function Title({ card }: { card: WatchTonightCard }) {
  const logo = useMediaUrl()(card.logo_url);
  const titleArt = useProfileSetting('ui.title_art');
  const [failed, setFailed] = useState(false);
  const title = cardTitle(card);
  if (logo === null || !titleArt.known || !titleArt.value || failed) {
    return <h1 className="detail-title">{title}</h1>;
  }
  return <img className="detail-logo" src={logo} alt={title} onError={() => setFailed(true)} />;
}

function Facts({ card }: { card: WatchTonightCard }) {
  const t = useT();
  const { hideOverview } = heroProtection(card, useSpoilerSettings());
  const { season_number: season, episode_number: episode, series_title } = card;
  const { label, title } = useNameEpisode()(
    card,
    season !== undefined && episode !== undefined
      ? t('hero.episodeIdentity', { season, episode })
      : null,
  );
  const episodeLine = isEpisode(card)
    ? [
        label,
        // Without its series' name the episode's own stands above as the title.
        series_title ? title : null,
      ]
        .filter(Boolean)
        .join(' – ')
    : null;
  const meta = [card.year, runtimeChip(card.runtime ?? 0, t), card.content_rating]
    .filter(Boolean)
    .join(' · ');
  const genres = card.genres.slice(0, MAX_GENRES).join(' · ');
  const names = card.cast.map((person) => person.name).join(', ');
  return (
    <>
      <p className="detail-kicker">{t(SOURCE_LABELS[card.watch_tonight_source])}</p>
      <Title key={card.content_id} card={card} />
      {episodeLine ? <p className="detail-subtitle">{episodeLine}</p> : null}
      {meta ? <p className="detail-meta">{meta}</p> : null}
      {genres ? <p className="detail-meta">{genres}</p> : null}
      {card.overview && !hideOverview ? <p className="detail-synopsis">{card.overview}</p> : null}
      {names ? <p className="detail-credits">{t('watchTonight.with', { names })}</p> : null}
    </>
  );
}

function Skeleton() {
  const t = useT();
  return (
    <div
      className="detail-text suggestion"
      role="status"
      aria-label={t('watchTonight.loading')}
      data-testid="suggestion-loading"
    >
      <div className="skeleton-bar suggestion-skeleton-source" />
      <div className="skeleton-bar detail-skeleton-title" />
      <div className="skeleton-bar detail-skeleton-meta" />
      <div className="skeleton-bar detail-skeleton-meta" />
      <div className="skeleton-bar detail-skeleton-synopsis" />
      <div className="skeleton-bar suggestion-skeleton-cast" />
      <div className="detail-row detail-actions">
        <div className="skeleton-bar detail-skeleton-play" />
        <div className="skeleton-bar suggestion-skeleton-button" />
        <div className="skeleton-bar suggestion-skeleton-button" />
      </div>
    </div>
  );
}

/** What stands in the suggestion's place when there is none: a line, and the ways on. */
function Message({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <div className="detail-text suggestion" role="status" data-testid={testId}>
      <h1 className="suggestion-message">{title}</h1>
      <div className="detail-row detail-actions">{children}</div>
    </div>
  );
}

export interface SuggestionScreenProps extends ItemHandlers {
  mode: WatchTonightMode;
  /** It outlives this screen, which the player and a title's page cover. */
  memory: WatchTonightMemory;
  onBack: () => void;
  /** The server has no Watch Tonight (it is older): the viewer has been told, and must leave. */
  onMissing: () => void;
}

const NO_GENRES: readonly string[] = [];

/**
 * The second step of Watch Tonight: one suggestion at a time over its backdrop, with Play. When the
 * server has no more, a last page offers to start over.
 */
export function SuggestionScreen({
  mode,
  memory,
  onPlay,
  onOpenDetail,
  onBack,
  onMissing,
}: SuggestionScreenProps) {
  const t = useT();
  const notify = useNotify();
  const artOf = useSlideArt();
  const targets = { play: onPlay, openDetail: onOpenDetail };
  const [run, setRun] = useState(memory.run);
  const [chosen, setChosen] = useState(memory.genres);
  // "Continue something" has no genres to choose.
  const genres = mode === 'discover' ? chosen : NO_GENRES;
  const {
    data,
    isPending,
    isError,
    isMissing,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useWatchTonightCards(mode, genres, run);
  const cards = data?.pages.flatMap((page) => page.items) ?? [];
  // One past the last card once more was asked for: the last card shows while a page is on its way,
  // and the end when there is none.
  const [wanted, setWanted] = useState(memory.shown);
  const index = Math.min(wanted, cards.length - 1);
  const card = wanted < cards.length || hasNextPage ? cards[index] : undefined;

  // The next picture is there when its suggestion is asked for.
  const upcoming = cards[index + 1];
  const nextArt = upcoming ? artOf(upcoming) : null;
  useEffect(() => prefetchImage(nextArt), [nextArt]);

  useEffect(() => {
    if (!isMissing) return;
    notify(t('watchTonight.missing'));
    onMissing();
    // Once: the callbacks change with every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMissing]);

  const show = (next: number) => {
    memory.show(next);
    setWanted(next);
  };
  const startOver = () => {
    memory.startOver();
    setRun(memory.run);
    setWanted(memory.shown);
  };
  const another = async () => {
    show(index + 1);
    if (index + 1 < cards.length) return;
    const { isError: failed } = await fetchNextPage({ cancelRefetch: false });
    if (failed) notify(t('forYou.error'));
  };
  const previous = () => {
    show(index - 1);
    // At the first card this button goes. The navigation would move the focus only 300 ms later.
    if (index === 1) void setFocus(PLAY_KEY);
  };
  const back = (
    <Button focusKey="suggestion-back" className="detail-pill" onClick={onBack}>
      {t('watchTonight.back')}
    </Button>
  );

  let body;
  if (card) {
    const resumes = resumePoint(card, (card.runtime ?? 0) * 60) !== null;
    body = (
      <>
        <BackdropLayer backdrop={artOf(card)} scrolled={false} />
        <div className="detail-text suggestion" data-testid="suggestion">
          <Facts card={card} />
          <div className="detail-row detail-actions">
            <Button
              focusKey={PLAY_KEY}
              className="detail-pill detail-play"
              autoFocus
              onClick={() => playCard(card, targets)}
            >
              <Play size={28} fill="currentColor" aria-hidden="true" />
              <span className="detail-play-label">
                {t(resumes ? 'watchTonight.resume' : 'watchTonight.play')}
              </span>
            </Button>
            <Button
              focusKey="suggestion-another"
              className="detail-pill"
              aria-busy={isFetchingNextPage}
              onClick={() => void another()}
            >
              {isFetchingNextPage ? (
                <span className="spinner" aria-hidden="true" />
              ) : (
                <ChevronRight size={28} aria-hidden="true" />
              )}
              {t('watchTonight.another')}
            </Button>
            {index > 0 ? (
              <Button focusKey="suggestion-previous" className="detail-pill" onClick={previous}>
                <ChevronLeft size={28} aria-hidden="true" />
                {t('watchTonight.previous')}
              </Button>
            ) : null}
            <Button
              focusKey="suggestion-info"
              className="detail-pill"
              onClick={() => openItem(card, targets)}
            >
              <Info size={28} aria-hidden="true" />
              {t('watchTonight.moreInfo')}
            </Button>
          </div>
        </div>
      </>
    );
  } else if (isPending || isMissing) {
    body = <Skeleton />;
  } else if (isError) {
    body = (
      <Message title={t('forYou.error')} testId="suggestion-error">
        <Button
          focusKey="suggestion-retry"
          className="detail-pill"
          autoFocus
          onClick={() => void refetch()}
        >
          {t('common.retry')}
        </Button>
        {back}
      </Message>
    );
  } else if (cards.length === 0) {
    body = (
      <Message title={t('watchTonight.empty')} testId="suggestion-empty">
        {back}
        {genres.length > 0 ? (
          <Button
            focusKey="suggestion-all-genres"
            className="detail-pill"
            onClick={() => {
              memory.chooseGenres(NO_GENRES);
              setChosen(NO_GENRES);
            }}
          >
            {t('watchTonight.withoutGenres')}
          </Button>
        ) : null}
      </Message>
    );
  } else {
    body = (
      <Message title={t('watchTonight.end')} testId="suggestion-end">
        <Button
          focusKey="suggestion-start-over"
          className="detail-pill"
          autoFocus
          onClick={startOver}
        >
          {t('watchTonight.startOver')}
        </Button>
        {back}
      </Message>
    );
  }
  return (
    <main className="detail watch-tonight" data-testid="watch-tonight">
      {body}
    </main>
  );
}
