import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FocusGroup, useFocusHeir } from '../../app/nav';
import { useRefreshNotice } from '../../app/notice';
import { LoadError } from '../../app/shell/LoadError';
import { useBarAway } from '../../app/shell/ShellBar';
import { useSilo } from '../../app/SiloContext';
import { Button } from '../../app/ui';
import { useLanguage, useT } from '../../i18n';
import {
  Artwork,
  rowFocusKey,
  slotWidth,
  tmdbPicture,
  type FocusIndexMemory,
  type RowPlace,
  type RowReach,
} from '../../ui/media';
import { RowStack, useStackPlace } from '../home/RowStack';
import { useProfileSetting } from '../settings/profileSettings';
import { kindAndYear, openTitle, type RequestCardHandlers } from './cards';
import { EndRequestDialog } from './EndRequestDialog';
import {
  askedSeasons,
  downloadInfo,
  groupRequests,
  historyText,
  seasonsThere,
} from './requestFacts';
import {
  useMyRequests,
  useRemovalOffered,
  useRemoveRequest,
  useWithdrawRequest,
  type MyRequest,
} from './queries';
import { endAction, requestStanding, type EndAction } from './standing';

/** The poster's width: --request-poster in src/styles/requests.css. */
const POSTER_WIDTH = 120;
/**
 * The window holds five of these rows. The active one stands in its middle, but at the list's ends, where up
 * to four others are on one side of it.
 */
const REACH: RowReach = { moving: [4, 4], resting: [4, 4] };
/** The rows under the page's heading, which show while the switch has the focus. */
const FIRST_ROWS = 4;

interface ListRow {
  id: string;
  /** The heading of the row's group, and how many it holds; only its first row draws them. */
  title: string;
  count?: number;
  request: MyRequest;
}

/** What a row can ask of the list; the same as long as the page's handlers are. */
interface RowHandlers {
  onOpen: (request: MyRequest) => void;
  onEnd: (action: EndAction, request: MyRequest) => void;
}

/**
 * The account's own requests under each other, by what happens next. The rows are as high as their text
 * needs, so the list measures where the active one stands and slides by a transform.
 */
export function MyRequests({
  barred,
  atHead,
  memory,
  onDiscover,
  onOpenDetail,
  onOpenRequest,
}: RequestCardHandlers & {
  /** The profile can request nothing: there is no Discover, and no page to request a title from. */
  barred: boolean;
  /** The heading over the list has the focus: the page shows its top. */
  atHead: boolean;
  /** The row that had the focus when the list was last shown. */
  memory: FocusIndexMemory;
  onDiscover: () => void;
}) {
  const t = useT();
  const read = useMyRequests({ shown: true });
  const { data, isPending, refetch, dataUpdatedAt, errorUpdatedAt } = read;
  useRefreshNotice(read, t('requests.yours.refreshFailed'));

  const [ending, setEnding] = useState<{ action: EndAction; request: MyRequest } | null>(null);
  const withdraw = useWithdrawRequest();
  const remove = useRemoveRequest();
  const busy = withdraw.isPending || remove.isPending;
  const onOpen = useCallback(
    (request: MyRequest) => openTitle(request, { onOpenDetail, onOpenRequest }),
    [onOpenDetail, onOpenRequest],
  );
  const onEnd = useCallback(
    (action: EndAction, request: MyRequest) => {
      if (!busy) setEnding({ action, request });
    },
    [busy],
  );

  if (isPending) return <ListSkeleton />;
  if (!data) {
    return (
      <LoadError page="requests" text={t('requests.yours.error')} onRetry={() => void refetch()} />
    );
  }
  return (
    <>
      {data.length === 0 ? (
        <div className="home-message" data-testid="my-requests-empty">
          <p className="note">{t('requests.yours.empty')}</p>
          {barred ? null : (
            <Button focusKey="requests-to-discover" onClick={onDiscover}>
              {t('requests.yours.discover')}
            </Button>
          )}
        </div>
      ) : (
        <RequestList
          requests={data}
          // The last answer, or the last time there was none: an estimate ends either way.
          now={Math.max(dataUpdatedAt, errorUpdatedAt)}
          barred={barred}
          atHead={atHead}
          memory={memory}
          onOpen={onOpen}
          onEnd={onEnd}
        />
      )}
      {ending ? (
        <EndRequestDialog
          action={ending.action}
          title={ending.request.title}
          onConfirm={() =>
            (ending.action === 'withdraw' ? withdraw : remove).mutate(ending.request.id)
          }
          onClose={() => setEnding(null)}
        />
      ) : null}
    </>
  );
}

function RequestList({
  requests,
  now,
  barred,
  atHead,
  memory,
  ...handlers
}: RowHandlers & {
  requests: readonly MyRequest[];
  now: number;
  barred: boolean;
  atHead: boolean;
  memory: FocusIndexMemory;
}) {
  const t = useT();
  const accountId = useSilo().session.get()?.user?.id;
  const removes = useRemovalOffered();
  const rows = useMemo(
    () =>
      groupRequests(requests).flatMap(({ title, requests: group }) =>
        group.map((request, index): ListRow => ({
          id: request.id,
          title: t(title),
          count: index === 0 ? group.length : undefined,
          request,
        })),
      ),
    [requests, t],
  );
  const { activeRow, stack } = useStackPlace(rows, memory);
  const away = !atHead && activeRow > 0;
  useBarAway(away);
  const list = useSlide(rows, activeRow, away);
  return (
    <div ref={list} className="request-list" data-testid="my-requests">
      <RowStack
        stack={stack}
        focusKey="requests-mine"
        keepFirst={FIRST_ROWS}
        reach={REACH}
        renderRow={(row, { mounted, rowIndex, onRowFocused }) => (
          <RequestItem
            {...row}
            {...handlers}
            opens={!barred || !!row.request.library_content_id}
            action={endAction(row.request, accountId, removes)}
            now={now}
            mounted={mounted}
            rowIndex={rowIndex}
            onRowFocused={onRowFocused}
          />
        )}
      />
    </div>
  );
}

/**
 * Slides the list so that its active row, with the heading over it, stands in the middle of the window, or
 * as near to it as the list's ends allow; the list's own padding keeps them inside the safe area. Only a
 * step to another row is animated: when the list changes above that row, the row stays where it is. A step
 * can change it too, because a row that is not drawn has the height of its strip: the slide then starts
 * from where the rows in view are.
 */
function useSlide(rows: readonly ListRow[], activeRow: number, away: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const stood = useRef<{ row: HTMLElement; top: number; stands: string } | null>(null);
  useLayoutEffect(() => {
    const list = ref.current!;
    const row = list.getElementsByClassName('request-item')[activeRow] as HTMLElement;
    const stands = `${rows[activeRow]!.id}:${away}`;
    const place = () => {
      const before = stood.current;
      stood.current = { row, top: row.offsetTop, stands };
      // The list appears at its place: measuring it has given it a first one that it would slide from.
      const moves = before !== null && before.stands !== stands;
      const grown = moves && before.row.isConnected ? before.row.offsetTop - before.top : 0;
      if (grown !== 0) {
        const { m42: y } = new DOMMatrix(getComputedStyle(list).transform);
        list.style.transition = 'none';
        list.style.transform = `translateY(${y - grown}px)`;
        // Read, so that the slide below starts there.
        list.getBoundingClientRect();
      }
      const room = window.innerHeight;
      const centred = (room - row.offsetHeight) / 2 - row.offsetTop;
      const top = Math.min(0, Math.max(room - list.offsetHeight, centred));
      const transform = `translateY(${away ? Math.round(top - list.offsetTop) : 0}px)`;
      if (transform === list.style.transform) return;
      list.style.transition = moves ? '' : 'none';
      list.style.transform = transform;
    };
    place();
    // jsdom has none. A row has its own height only once it is mounted.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    observer.observe(list);
    return () => observer.disconnect();
  }, [rows, activeRow, away]);
  return ref;
}

type RequestLineProps = RowHandlers &
  Pick<RowPlace, 'rowIndex' | 'onRowFocused'> & {
    request: MyRequest;
    /** Whether there is a page to open. The row takes the focus either way. */
    opens: boolean;
    /** What the button at the row's end does; without one there is no button. */
    action: EndAction | null;
    now: number;
  };

/** A place of the list, with the heading of its group when it is the group's first. */
const RequestItem = memo(function RequestItem({
  title,
  count,
  mounted,
  ...line
}: ListRow & RequestLineProps & Pick<RowPlace, 'mounted'>) {
  return (
    <div className="request-item">
      {count === undefined ? null : (
        <h2 className="request-group" data-testid="request-group">
          {title} <span>{count}</span>
        </h2>
      )}
      <div className="request-strip">{mounted ? <RequestLine {...line} /> : null}</div>
    </div>
  );
});

const openKey = (id: string) => `request-open:${id}`;

function RequestLine({
  request,
  opens,
  action,
  now,
  rowIndex,
  onRowFocused,
  onOpen,
  onEnd,
}: RequestLineProps) {
  const { id } = request;
  const focusKey = openKey(id);
  const noteFocus = useFocusHeir(focusKey);
  const rowFocused = useCallback(() => onRowFocused(rowIndex), [onRowFocused, rowIndex]);
  return (
    <FocusGroup
      focusKey={rowFocusKey(id)}
      enterable
      saveLastFocusedChild={false}
      preferredChildFocusKey={focusKey}
      className="request-line"
      data-testid="my-request"
    >
      <Button
        focusKey={focusKey}
        className="request-row"
        onFocused={() => {
          noteFocus();
          rowFocused();
        }}
        aria-disabled={!opens}
        onClick={opens ? () => onOpen(request) : undefined}
      >
        <span className="request-poster">
          <Artwork
            src={tmdbPicture(request.poster_path, 'poster', slotWidth(POSTER_WIDTH, 1))}
            title={request.title}
          />
        </span>
        <RequestText request={request} now={now} />
      </Button>
      {action ? (
        <EndButton
          focusKey={`request-end:${id}`}
          action={action}
          onFocused={rowFocused}
          onClick={() => onEnd(action, request)}
        />
      ) : null}
    </FocusGroup>
  );
}

function RequestText({ request, now }: { request: MyRequest; now: number }) {
  const t = useT();
  const lang = useLanguage();
  const format = useProfileSetting('ui.date_format').value;
  const { word, icon: Icon } = requestStanding(request.state);
  const { outcome_reason: reason } = request;
  const download = request.download ? downloadInfo(request.download, now, t) : null;
  const facts = [kindAndYear(request, t), askedSeasons(request, t)].filter(Boolean).join(' · ');
  const there = seasonsThere(request, t);
  return (
    <span className="request-text">
      <span className="request-head">
        <span className="request-title">{request.title}</span>
        <span className="request-state">
          <Icon size={22} aria-hidden="true" />
          {t(word)}
        </span>
      </span>
      <span className="request-facts">{facts}</span>
      {there ? <span>{there}</span> : null}
      <span>{historyText(request, now, { t, lang, format })}</span>
      {reason ? <span>{t('requests.reason', { reason })}</span> : null}
      {download ? (
        <span className="request-download">
          {download.percent === null ? null : (
            <span className="request-bar">
              <span style={{ width: `${download.percent}%` }} />
            </span>
          )}
          {download.text}
        </span>
      ) : null}
    </span>
  );
}

/** It leaves with what it does, and the focus goes to the row it stood in, else to a neighbour. */
function EndButton({
  focusKey,
  action,
  onFocused,
  onClick,
}: {
  focusKey: string;
  action: EndAction;
  onFocused: () => void;
  onClick: () => void;
}) {
  const t = useT();
  const noteFocus = useFocusHeir(focusKey);
  return (
    <Button
      focusKey={focusKey}
      onFocused={() => {
        noteFocus();
        onFocused();
      }}
      onClick={onClick}
    >
      {t(action === 'withdraw' ? 'requests.withdraw.confirm' : 'requests.remove')}
    </Button>
  );
}

/** The loading stand-in: a group's heading and the rows that fit under it. */
function ListSkeleton() {
  const t = useT();
  return (
    <div
      role="status"
      aria-label={t('home.grid.loading')}
      className="request-list"
      data-testid="my-requests-loading"
    >
      {Array.from({ length: FIRST_ROWS }, (_, index) => (
        <div key={index} className="request-item" aria-hidden="true">
          {index === 0 ? <div className="request-group skeleton-title" /> : null}
          <div className="request-line">
            <div className="btn request-row skeleton">
              <span className="request-poster skeleton-block" />
              <span className="request-text">
                <span className="skeleton-line skeleton-line-title" />
                <span className="skeleton-line skeleton-line-sub" />
                <span className="skeleton-line skeleton-line-sub" />
              </span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
