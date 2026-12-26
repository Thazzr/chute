import { useEffect, useMemo, useRef } from 'react';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import { useNotify } from '../../app/notice';
import { useBarAway } from '../../app/shell/ShellBar';
import { tabKey } from '../../app/shell/tabs';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import { RowSkeleton, type FocusIndexMemory } from '../../ui/media';
import { RowStack, useRowStack, type StackRow } from '../home/RowStack';
import { useItemOpener, type ItemHandlers } from '../home/useItemOpener';
import type { ExploreTarget, RecommendationTarget } from '../library/targets';
import { isRecommendationKind, useDiscover, type RecommendationRow } from './queries';
import { TasteCard } from './TasteCard';

/** Rows built from the profile's own history; all others are the same for everyone. */
const PERSONAL_TYPES = ['cluster', 'similar_users_liked'];

interface ForYouRow extends StackRow {
  type: string;
  /** What "Explore all" opens; null for a row without a full list. */
  target: RecommendationTarget | null;
}

function rowFrom(row: RecommendationRow, title: string): ForYouRow {
  const { type, kind, key, items } = row;
  const target = isRecommendationKind(kind) ? { kind, key, title } : null;
  return {
    // The server gives its rows no id; one without a kind is told apart by its title.
    id: `${type}:${kind ?? row.title}:${key ?? ''}`,
    type,
    title,
    shape: 'poster',
    items,
    hasMore: target !== null,
    target,
  };
}

const RETRY_KEY = 'for-you-retry';

/** The first read failed. A viewer who waits on the tab lands on Retry; elsewhere the focus stays. */
function LoadError({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  useEffect(() => {
    if (getCurrentFocusKey() === tabKey('forYou')) void setFocus(RETRY_KEY);
  }, []);
  return (
    <div className="home-message" role="alert" data-testid="for-you-error">
      <p className="error">{t('forYou.error')}</p>
      <Button focusKey={RETRY_KEY} onClick={onRetry}>
        {t('common.retry')}
      </Button>
    </div>
  );
}

export interface ForYouScreenProps extends ItemHandlers {
  /** Where each row's focus was when the page was last shown; it outlives this screen. */
  memory: FocusIndexMemory;
  onExploreSection: (target: ExploreTarget) => void;
}

/**
 * The For You tab: the server's recommendation rows under a heading and the taste card. The rows
 * scroll with a transform; the heading shows with the first row and leaves with the top bar.
 */
export function ForYouScreen({
  memory,
  onPlay,
  onOpenDetail,
  onExploreSection,
}: ForYouScreenProps) {
  const t = useT();
  const titleOf = useSectionTitle();
  const notify = useNotify();
  const { data, isPending, isRefetchError, errorUpdatedAt, refetch } = useDiscover();
  const { open, play, menu } = useItemOpener({ onPlay, onOpenDetail });
  const rows = useMemo(
    () =>
      (data ?? []).filter((row) => row.items.length > 0).map((row) => rowFrom(row, titleOf(row))),
    [data, titleOf],
  );
  const { activeRow, offset, stack } = useRowStack(rows, memory);
  const away = activeRow > 0;
  useBarAway(away);

  // Each failed refresh is said once; one from before the page was shown is not said at all.
  const saidAt = useRef(errorUpdatedAt);
  useEffect(() => {
    if (!isRefetchError || errorUpdatedAt === saidAt.current) return;
    saidAt.current = errorUpdatedAt;
    notify(t('forYou.refreshFailed'));
  }, [isRefetchError, errorUpdatedAt, notify, t]);

  let body;
  if (isPending) {
    body = (
      <div role="status" aria-label={t('home.grid.loading')} data-testid="for-you-loading">
        <RowSkeleton shape="poster" />
        <RowSkeleton shape="poster" />
      </div>
    );
  } else if (!data) {
    body = <LoadError onRetry={() => void refetch()} />;
  } else if (rows.length === 0) {
    body = (
      <div className="home-message" data-testid="for-you-empty">
        <h2 className="section-title">{t('forYou.empty.title')}</h2>
        <p className="note">{t('forYou.empty.text')}</p>
      </div>
    );
  } else {
    body = (
      <RowStack
        stack={stack}
        focusKey="for-you-rows"
        className="for-you-rows"
        // From the second row on the rows also take the place of the heading, which has left.
        style={{
          transform: away
            ? `translateY(calc(${-offset}px - var(--for-you-head)))`
            : 'translateY(0px)',
        }}
        onOpen={open}
        onPlay={play}
        onHoldCard={menu}
        onExploreAll={(id) => {
          const target = rows.find((row) => row.id === id)?.target;
          if (target) onExploreSection(target);
        }}
      />
    );
  }

  const personal = rows.some((row) => PERSONAL_TYPES.includes(row.type));
  return (
    <section className="for-you" data-testid="for-you">
      <header className="for-you-head" data-away={away}>
        <div>
          <h1>{t('shell.tab.forYou')}</h1>
          {rows.length > 0 ? (
            <p data-testid="for-you-subtitle">
              {t(personal ? 'forYou.subtitle.personal' : 'forYou.subtitle.default')}
            </p>
          ) : null}
        </div>
        <TasteCard />
      </header>
      {body}
    </section>
  );
}
