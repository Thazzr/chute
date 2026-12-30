import { memo, useCallback, useMemo } from 'react';
import { FocusGroup, setFocus } from '../../app/nav';
import { useRefreshNotice } from '../../app/notice';
import { LoadError } from '../../app/shell/LoadError';
import { useBarAway } from '../../app/shell/ShellBar';
import { tabKey } from '../../app/shell/tabs';
import { useT } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import { Row, RowSkeleton, type FocusIndexMemory, type RowPlace } from '../../ui/media';
import { RowStack, useRowStack } from '../home/RowStack';
import { useRequestCards, type RequestCardHandlers } from './cards';
import { useRequestRows, type RequestTitle } from './queries';

/** A row of the page. Memoised like `CatalogRow`. */
const RequestRow = memo(function RequestRow({
  titles,
  cards,
  rowIndex,
  onRowFocused,
  ...row
}: RowPlace & {
  titles: readonly RequestTitle[];
  cards: ReturnType<typeof useRequestCards>;
}) {
  const rowFocused = useCallback(() => onRowFocused(rowIndex), [onRowFocused, rowIndex]);
  return <Row {...row} {...cards} items={titles} onRowFocused={rowFocused} />;
});

export interface RequestsScreenProps extends RequestCardHandlers {
  /** Where each row's focus was when the page was last shown; it outlives this screen. */
  memory: FocusIndexMemory;
}

/**
 * The Requests page: rows of movies and series the library may not have. It scrolls like For You, whose
 * styles it shares: the heading shows with the first row and leaves with the top bar.
 */
export function RequestsScreen({ memory, ...handlers }: RequestsScreenProps) {
  const t = useT();
  const titleOf = useSectionTitle();
  const read = useRequestRows();
  const { data, isPending, refetch } = read;
  useRefreshNotice(read, t('requests.refreshFailed'));
  const cards = useRequestCards(handlers);
  const rows = useMemo(
    () =>
      (data ?? []).map((row) => ({
        id: row.key,
        title: titleOf(row),
        shape: 'poster' as const,
        titles: row.titles,
      })),
    [data, titleOf],
  );
  const { activeRow, offset, stack } = useRowStack(rows, memory);
  const away = activeRow > 0;
  useBarAway(away);

  let body;
  if (isPending) {
    body = (
      <div role="status" aria-label={t('home.grid.loading')} data-testid="requests-loading">
        <RowSkeleton shape="poster" />
        <RowSkeleton shape="poster" />
      </div>
    );
  } else if (!data) {
    body = <LoadError page="requests" text={t('requests.error')} onRetry={() => void refetch()} />;
  } else if (rows.length === 0) {
    body = (
      <div className="home-message">
        <p className="note">{t('requests.empty')}</p>
      </div>
    );
  } else {
    body = (
      <RowStack
        stack={stack}
        focusKey="requests-rows"
        className="for-you-rows"
        // From the second row on the rows also take the place of the heading, which has left.
        style={{
          transform: away
            ? `translateY(calc(${-offset}px - var(--for-you-head)))`
            : 'translateY(0px)',
        }}
        renderRow={({ titles }, place) => <RequestRow {...place} titles={titles} cards={cards} />}
      />
    );
  }

  return (
    <FocusGroup
      focusKey="requests"
      enterable
      saveLastFocusedChild
      // The page can have nothing to focus (it is loading): the tab keeps it.
      onFocusSelf={() => void setFocus(tabKey('requests'))}
      className="for-you requests"
      data-testid="requests"
    >
      <header className="for-you-head" data-away={away}>
        <div className="for-you-intro">
          <div className="for-you-title">
            <h1>{t('shell.tab.requests')}</h1>
          </div>
          <p>{t('requests.lead')}</p>
        </div>
      </header>
      {body}
    </FocusGroup>
  );
}
