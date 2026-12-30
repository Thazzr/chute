import { useCallback, useMemo, useState } from 'react';
import { Library, Plus } from 'lucide-react';
import { FocusGroup, useBackHandler, useFocusHeir } from '../../app/nav';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import {
  BACKDROP_WIDTH,
  Row,
  rowFocusKey,
  tmdbPicture,
  type CardContext,
  type FocusIndexMemory,
} from '../../ui/media';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { CreditRow } from '../detail/CreditRow';
import { BackdropLayer, DetailHero } from '../detail/DetailHero';
import { DetailPage, DetailStandIn, useDetailScroll } from '../detail/DetailPage';
import { heroSynopsis, orderSeasons } from '../detail/info';
import { DETAIL_INSET, SEASON_CARDS } from '../detail/layout';
import { SynopsisDialog } from '../detail/SynopsisDialog';
import { SeasonCard, useRequestCards, type RequestCardHandlers } from './cards';
import { castEntries, heroItem } from './heroItem';
import {
  useRequestTitle,
  useSendRequest,
  useWithdrawRequest,
  type RequestDetail,
  type RequestSeason,
  type RequestTarget,
} from './queries';
import { SeasonChoiceDialog } from './SeasonChoiceDialog';
import { standing, type Standing } from './standing';

/** The page's blocks from top to bottom; the id of each row is the name of its block. */
const BLOCKS = ['seasons', 'cast', 'similar'] as const;
const ORDER = ['hero', ...BLOCKS] as const;

export interface RequestTitleScreenProps extends RequestCardHandlers {
  target: RequestTarget;
  /** The focused card of each row while another screen covers the page. */
  memory: FocusIndexMemory;
  onBack: () => void;
}

/**
 * The page of a movie or series that is not in the library: the app's title page made of what TMDB says of
 * it, with the button that asks for it in the place of Play.
 */
export function RequestTitleScreen({ target, onBack, ...body }: RequestTitleScreenProps) {
  return (
    <DetailStandIn query={useRequestTitle(target)} onBack={onBack}>
      {(read) => <RequestTitleBody {...read} {...body} mediaType={target.mediaType} />}
    </DetailStandIn>
  );
}

function RequestTitleBody({
  title,
  withdrawId,
  mediaType,
  memory,
  ...handlers
}: Omit<RequestTitleScreenProps, 'target' | 'onBack'> & {
  title: RequestDetail;
  /** The request the viewer can take back. */
  withdrawId: string | null;
  mediaType: RequestTarget['mediaType'];
}) {
  const t = useT();
  const hero = useMemo(() => heroItem(title), [title]);
  const people = useMemo(() => castEntries(title), [title]);
  const seasons = useMemo(() => orderSeasons(title.seasons), [title.seasons]);
  const { requestable } = title.request;

  const [dialog, setDialog] = useState<'synopsis' | 'send' | 'seasons' | 'withdraw' | null>(null);
  const closeDialog = () => setDialog(null);
  // The other dialogs answer Back themselves.
  useBackHandler(dialog === 'synopsis' ? closeDialog : undefined);

  const send = useSendRequest();
  const withdraw = useWithdrawRequest();
  const busy = send.isPending || withdraw.isPending;
  // Only a dialog calls it: the page opens on the button that asks for the title, and a stray OK there
  // must not start a download.
  const request = (seasons?: number[]) => {
    if (busy) return;
    send.mutate(
      {
        media_type: mediaType,
        tmdb_id: title.tmdb_id,
        title: title.title,
        year: title.year,
        overview: title.overview,
        poster_path: title.poster_path,
        backdrop_path: title.backdrop_path,
        seasons,
      },
      // The dialog that sent it closes, not one that was opened since.
      { onSuccess: () => setDialog((open) => (open === dialog ? null : open)) },
    );
  };

  const scroll = useDetailScroll(ORDER);
  const { fade, enter, inHero } = scroll;
  const inSeasons = useCallback(() => enter('seasons'), [enter]);
  const inCast = useCallback(() => enter('cast'), [enter]);
  const inSimilar = useCallback(() => enter('similar'), [enter]);

  const cards = useRequestCards(handlers);
  const chooseSeasons = useCallback(() => {
    if (requestable) setDialog('seasons');
  }, [requestable]);
  const seasonCard = useCallback(
    (season: RequestSeason, { focusKey, onFocused }: CardContext) => (
      <SeasonCard
        season={season}
        focusKey={focusKey}
        onFocused={onFocused}
        onOpen={chooseSeasons}
      />
    ),
    [chooseSeasons],
  );

  const sections = {
    seasons:
      seasons.length > 0 ? (
        <div data-zone="seasons" data-faded={fade('seasons')}>
          <Row
            rowId="seasons"
            title={t('detail.seasons')}
            shape="poster"
            metrics={SEASON_CARDS}
            items={seasons}
            getKey={seasonId}
            memory={memory}
            inset={DETAIL_INSET}
            onRowFocused={inSeasons}
            renderCard={seasonCard}
          />
        </div>
      ) : null,
    cast:
      people.length > 0 ? (
        <div data-zone="cast" data-faded={fade('cast')}>
          <CreditRow
            rowId="cast"
            title={t('detail.cast')}
            entries={people}
            memory={memory}
            onRowFocused={inCast}
          />
        </div>
      ) : null,
    similar:
      title.recommendations.length > 0 ? (
        <div data-zone="similar" data-faded={fade('similar')}>
          <Row
            {...cards}
            rowId="similar"
            title={t('detail.similar')}
            items={title.recommendations}
            memory={memory}
            inset={DETAIL_INSET}
            onRowFocused={inSimilar}
          />
        </div>
      ) : null,
  };

  return (
    <DetailPage
      type={title.media_type}
      scroll={scroll}
      backdrop={
        <BackdropLayer
          backdrop={tmdbPicture(title.backdrop_path, 'backdrop', BACKDROP_WIDTH)}
          scrolled={scroll.scrolled}
        />
      }
      hero={
        <DetailHero
          detail={hero}
          faded={scroll.scrolled}
          seasons={seasons}
          synopsis={heroSynopsis(hero, undefined, false)}
          onMore={() => setDialog('synopsis')}
          actions={
            <RequestActions
              title={title}
              onRequest={seasons.length > 0 ? chooseSeasons : () => setDialog('send')}
              onOpenDetail={handlers.onOpenDetail}
              onWithdraw={withdrawId === null ? undefined : () => !busy && setDialog('withdraw')}
              onFocused={inHero}
            />
          }
        />
      }
      sections={sections}
      stops={BLOCKS.filter((block) => sections[block]).map(rowFocusKey)}
    >
      {dialog === 'synopsis' && title.overview ? (
        <SynopsisDialog title={title.title} text={title.overview} onClose={closeDialog} />
      ) : null}
      {dialog === 'send' ? (
        <ChoiceDialog
          testId="request-send-dialog"
          label={t(`requests.send.${mediaType}`)}
          title={t(`requests.send.${mediaType}`)}
          description={title.year ? `${title.title} (${title.year})` : title.title}
          choices={[
            {
              key: 'request-send-confirm',
              label: t(send.isPending ? 'requests.sending' : 'requests.send.confirm'),
              onSelect: () => request(),
            },
            {
              key: 'request-send-cancel',
              label: t('requests.send.cancel'),
              onSelect: closeDialog,
            },
          ]}
          onClose={closeDialog}
        />
      ) : null}
      {dialog === 'seasons' ? (
        <SeasonChoiceDialog
          title={title}
          seasons={seasons}
          sending={send.isPending}
          onSend={request}
          onClose={closeDialog}
        />
      ) : null}
      {dialog === 'withdraw' && withdrawId !== null ? (
        <ChoiceDialog
          testId="request-withdraw-dialog"
          label={t('requests.withdraw.title')}
          title={t('requests.withdraw.title')}
          choices={[
            {
              key: 'request-withdraw-keep',
              label: t('requests.withdraw.keep'),
              onSelect: closeDialog,
            },
            {
              key: 'request-withdraw-confirm',
              label: t('requests.withdraw.confirm'),
              onSelect: () => {
                closeDialog();
                withdraw.mutate(withdrawId);
              },
            },
          ]}
          onClose={closeDialog}
        />
      ) : null}
    </DetailPage>
  );
}

const seasonId = (season: RequestSeason) => String(season.season_number);

type RequestActionsProps = Pick<RequestCardHandlers, 'onOpenDetail'> & {
  title: RequestDetail;
  onRequest: () => void;
  /** Set when the viewer can take the request back. */
  onWithdraw?: () => void;
  onFocused: () => void;
};

/**
 * The first pill asks for the title, or opens the library's own page of one that is there by now. Else it
 * says what stands in the way, and OK does nothing.
 */
function firstPill({
  title,
  onRequest,
  onOpenDetail,
}: RequestActionsProps): Standing & { onClick?: () => void } {
  const { media_type: type, library_content_id: itemId, request } = title;
  // Also a series with a request for some of its seasons: it can still be asked for the others.
  if (request.requestable) {
    const word = type === 'series' ? 'requests.series' : 'requests.movie';
    return { word, icon: Plus, onClick: onRequest };
  }
  if (itemId) {
    const onClick = () => onOpenDetail({ itemId });
    return { word: 'requests.openInLibrary', icon: Library, onClick };
  }
  // It has nothing to say only of a title that can be requested.
  return standing(title)!;
}

/**
 * What can be done about the title. The first pill is there in every state, so it is where the page opens,
 * where Up comes back to, and where the focus stays while the state changes.
 */
function RequestActions(props: RequestActionsProps) {
  const t = useT();
  const { onWithdraw, onFocused } = props;
  const { word, icon: Icon, onClick } = firstPill(props);
  return (
    <FocusGroup
      focusKey="request-actions"
      enterable
      saveLastFocusedChild={false}
      className="detail-row detail-actions"
      role="group"
      data-testid="request-actions"
    >
      <Button
        focusKey="request-send"
        className={onClick ? 'detail-pill detail-play' : 'detail-pill'}
        autoFocus
        aria-disabled={!onClick}
        onFocused={onFocused}
        onClick={onClick}
      >
        <Icon size={28} aria-hidden="true" />
        <span className="detail-play-label">{t(word)}</span>
      </Button>
      {onWithdraw ? <WithdrawButton onClick={onWithdraw} /> : null}
    </FocusGroup>
  );
}

/** It leaves with the request, and the focus goes to the pill on its left if it has it then. */
function WithdrawButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  const noteFocus = useFocusHeir('request-withdraw');
  return (
    <Button
      focusKey="request-withdraw"
      className="detail-pill"
      onFocused={noteFocus}
      onClick={onClick}
    >
      {t('requests.withdraw')}
    </Button>
  );
}
