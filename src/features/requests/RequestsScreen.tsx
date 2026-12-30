import { memo, useCallback, useMemo, useState } from 'react';
import {
  FocusGroup,
  getCurrentFocusKey,
  isInside,
  setFocus,
  stackArrows,
  useKeyFocusWithin,
} from '../../app/nav';
import { useRefreshNotice } from '../../app/notice';
import { LoadError } from '../../app/shell/LoadError';
import { useContentBack } from '../../app/shell/ShellBack';
import { useBarAway, useContentAway } from '../../app/shell/ShellBar';
import { Button } from '../../app/ui';
import { useT, type MessageKey } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import { Row, RowSkeleton, type FocusIndexMemory, type RowPlace } from '../../ui/media';
import { SynopsisDialog } from '../detail/SynopsisDialog';
import { RowStack, useRowStack } from '../home/RowStack';
import { PillRow } from '../library/PillRow';
import { useRequestCards, type RequestCardHandlers } from './cards';
import { MyRequests } from './MyRequests';
import { useMyRequests, useRequestAccess, useRequestRows, type RequestTitle } from './queries';
import { REQUEST_VIEWS, type RequestsMemory, type RequestView } from './requestsMemory';
import { REQUEST_STATES } from './standing';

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

const HEAD_KEY = 'requests-head';
const VIEWS_KEY = 'requests-views';
const VIEW_KEY_PREFIX = 'requests-view:';
const BODY_KEY = 'requests-body';
/** The rows under the page's heading, which show while the switch has the focus. */
const FIRST_ROWS = 2;
const LEADS: Record<RequestView, MessageKey> = {
  discover: 'requests.lead',
  yours: 'requests.yours.lead',
};

export interface RequestsScreenProps extends RequestCardHandlers {
  memory: RequestsMemory;
}

/**
 * The Requests page: what the library may not have, to ask for, and what the account has asked for. The
 * switch stands in the heading, which shows with the first row and leaves with the top bar, like on For You,
 * whose styles the page shares. Back leads from a view to the switch, which has the page show its top;
 * the place in the view is kept, and Down leads back to it.
 *
 * A profile that is barred from requests gets the list of those it has made and nothing else, so there is no
 * switch either, and Back leads from the list to the bar.
 */
export function RequestsScreen({ memory, ...handlers }: RequestsScreenProps) {
  const t = useT();
  const barred = useRequestAccess() === 'own';
  const [chosen, setView] = useState(memory.view);
  const view = barred ? 'yours' : chosen;
  const [explaining, setExplaining] = useState(false);
  const [atHead, setAtHead] = useState(memory.atHead);
  const show = (next: RequestView) => {
    memory.show(next);
    setView(next);
  };
  const standAtHead = (head: boolean) => {
    memory.standAtHead(head);
    setAtHead(head);
  };
  const focusWithin = useKeyFocusWithin((within) => {
    if (within) standAtHead(false);
  });
  useContentBack(() => {
    if (explaining) {
      setExplaining(false);
      return true;
    }
    if (barred || !isInside(getCurrentFocusKey(), BODY_KEY)) return false;
    void setFocus(VIEWS_KEY);
    return true;
  });
  const place = { ...handlers, atHead, memory: memory.places[view] };
  return (
    <FocusGroup
      focusKey="requests"
      enterable
      saveLastFocusedChild
      preferredChildFocusKey={barred ? BODY_KEY : HEAD_KEY}
      onArrow={stackArrows([HEAD_KEY, BODY_KEY])}
      className="for-you requests"
      data-testid="requests"
    >
      <RequestsHead
        barred={barred}
        view={view}
        onView={show}
        onExplain={() => setExplaining(true)}
        onFocused={() => standAtHead(true)}
      />
      <FocusGroup
        focusKey={BODY_KEY}
        enterable
        saveLastFocusedChild
        // The view can have nothing to focus (it is loading): the heading keeps it.
        onFocusSelf={() => void setFocus(HEAD_KEY)}
        onFocusWithin={focusWithin}
      >
        {view === 'discover' ? (
          <Discover {...place} />
        ) : (
          <MyRequests
            {...place}
            barred={barred}
            onDiscover={() => {
              show('discover');
              void setFocus(`${VIEW_KEY_PREFIX}discover`);
            }}
          />
        )}
      </FocusGroup>
      {explaining ? (
        <SynopsisDialog
          title={t('requests.meanings')}
          text={<StateMeanings />}
          onClose={() => setExplaining(false)}
        />
      ) : null}
    </FocusGroup>
  );
}

/** What each state of a request means, under the word and the icon the list has for it. */
function StateMeanings() {
  const t = useT();
  return (
    <ul className="request-meanings">
      {REQUEST_STATES.map(({ word, icon: Icon, meaning }) => (
        <li key={word}>
          <Icon size={28} aria-hidden="true" />
          <span>
            <strong>{t(word)}</strong>
            {t(meaning)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function RequestsHead({
  barred,
  view,
  onView,
  onExplain,
  onFocused,
}: {
  barred: boolean;
  view: RequestView;
  onView: (view: RequestView) => void;
  onExplain: () => void;
  onFocused: () => void;
}) {
  const t = useT();
  const count = useMyRequests().data?.length ?? 0;
  const labels: Record<RequestView, string> = {
    discover: t('requests.view.discover'),
    yours: count > 0 ? t('requests.view.yoursCount', { count }) : t('requests.view.yours'),
  };
  return (
    <header className="for-you-head" data-away={useContentAway()}>
      <div className="for-you-intro">
        <div className="for-you-title">
          <h1>{t('shell.tab.requests')}</h1>
          <FocusGroup
            focusKey={HEAD_KEY}
            enterable
            saveLastFocusedChild={false}
            preferredChildFocusKey={barred ? undefined : VIEWS_KEY}
            className="requests-head"
          >
            {view === 'yours' ? (
              <Button focusKey="requests-meanings" onFocused={onFocused} onClick={onExplain}>
                {t('requests.meanings')}
              </Button>
            ) : null}
            {barred ? null : (
              <PillRow
                focusKey={VIEWS_KEY}
                keyPrefix={VIEW_KEY_PREFIX}
                label={t('requests.views')}
                items={REQUEST_VIEWS.map((id) => ({ id, label: labels[id] }))}
                selected={view}
                onPick={(id) => onView(id as RequestView)}
                onFocused={onFocused}
                className="lib-switch"
                testId="requests-views"
              />
            )}
          </FocusGroup>
        </div>
        <p>{t(barred ? 'requests.barred.lead' : LEADS[view])}</p>
      </div>
    </header>
  );
}

/** Rows of movies and series the library may not have. */
function Discover({
  atHead,
  memory,
  ...handlers
}: RequestCardHandlers & {
  /** The switch over the rows has the focus: the page shows its top. */
  atHead: boolean;
  /** Where each row's focus was when the view was last shown. */
  memory: FocusIndexMemory;
}) {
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
  const away = !atHead && activeRow > 0;
  useBarAway(away);

  if (isPending) {
    return (
      <div role="status" aria-label={t('home.grid.loading')} data-testid="requests-loading">
        <RowSkeleton shape="poster" />
        <RowSkeleton shape="poster" />
      </div>
    );
  }
  if (!data) {
    return <LoadError page="requests" text={t('requests.error')} onRetry={() => void refetch()} />;
  }
  if (rows.length === 0) {
    return (
      <div className="home-message">
        <p className="note">{t('requests.empty')}</p>
      </div>
    );
  }
  return (
    <RowStack
      stack={stack}
      focusKey="requests-rows"
      className="for-you-rows"
      keepFirst={FIRST_ROWS}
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
