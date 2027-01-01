import { Check, Crown, LogOut, Vote } from 'lucide-react';
import { useDeferredValue, useEffect, useState } from 'react';
import {
  Focusable,
  FocusGroup,
  setFocus,
  useBackHandler,
  useFocusHeir,
  useReturnFocus,
} from '../../app/nav';
import { useSilo } from '../../app/SiloContext';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { useNameEpisode } from '../../ui/media';
import { QrCode } from '../auth/SignInScreen';
import { DetailBackdrop } from '../detail/DetailHero';
import { initials, runtimeChip, type ItemDetail } from '../detail/info';
import { useItemDetail } from '../detail/queries';
import { inviteAddress } from './invite';
import { useRoom } from './party';
import { useWatchParty, type RoomSnapshot } from './queries';
import type { RoomEnd } from './room/roomConnection';
import { SuggestionList, SuggestionListSkeleton, SuggestionsButton } from './SuggestionList';

const MODE_KEY = 'party-mode-switch';
const READY_KEY = 'party-ready';
const CANCEL_KEY = 'party-end-cancel';
/** As many people as the panel has room for at the largest text size. */
const SHOWN_PEOPLE = 6;
/** A browser that loses the room is back sooner than this. */
const HOST_AWAY_MS = 3000;

const guestsOf = (room: RoomSnapshot) => (room.members ?? []).filter((member) => !member.is_host);

/**
 * Tells the room that this guest is ready, or takes it back. It goes when the title starts or is
 * withdrawn, so it names who gets its focus.
 */
function Ready({
  ready,
  autoFocus,
  onChange,
}: {
  ready: boolean;
  autoFocus: boolean;
  onChange: (ready: boolean) => void;
}) {
  const t = useT();
  const onFocused = useFocusHeir(READY_KEY);
  return (
    <Button
      focusKey={READY_KEY}
      className="party-button"
      aria-pressed={ready}
      autoFocus={autoFocus}
      onFocused={onFocused}
      onClick={() => onChange(!ready)}
    >
      {ready ? <Check size={28} aria-hidden="true" /> : null}
      {t(ready ? 'watchParty.isReady' : 'watchParty.imReady')}
    </Button>
  );
}

function TitleFacts({ detail }: { detail: ItemDetail }) {
  const t = useT();
  const nameEpisode = useNameEpisode();
  const { season_number: season, episode_number: episode, series_title: series } = detail;
  const { label, title } = nameEpisode(
    detail,
    season !== undefined && episode !== undefined
      ? t('hero.episodeIdentity', { season, episode })
      : null,
  );
  const meta = [detail.year, runtimeChip(detail.runtime ?? 0, t), detail.content_rating];
  return (
    <>
      <h2 className="detail-title">{series ?? title}</h2>
      {series ? (
        <p className="detail-subtitle">{[label, title].filter(Boolean).join(' – ')}</p>
      ) : null}
      <p className="detail-meta">{meta.filter(Boolean).join(' · ')}</p>
    </>
  );
}

/** The title that is up next or playing, over its picture. */
function Title({ room, contentId }: { room: RoomSnapshot; contentId: string }) {
  const t = useT();
  const { data: detail, isError } = useItemDetail(contentId);
  const guests = guestsOf(room);
  const playing = room.phase === 'playing';
  if (!detail && !isError)
    return (
      <div className="party-title-text" role="status" aria-label={t('watchParty.titleLoading')}>
        <div className="skeleton-bar detail-skeleton-meta" />
        <div className="skeleton-bar detail-skeleton-title" />
        <div className="skeleton-bar detail-skeleton-meta" />
        <div className="skeleton-bar detail-skeleton-meta" />
      </div>
    );
  return (
    <>
      {detail ? <DetailBackdrop detail={detail} scrolled={false} /> : null}
      <div className="party-title-text">
        <p className="detail-kicker">
          {t(playing ? 'watchParty.nowPlaying' : 'watchParty.upNext')}
        </p>
        {detail ? (
          <TitleFacts detail={detail} />
        ) : (
          <h2 className="detail-title">{t('watchParty.titleUnavailable')}</h2>
        )}
        {playing ? null : (
          <p className="detail-meta">
            {guests.length > 0
              ? t('watchParty.ready', {
                  ready: guests.filter((member) => member.lobby_ready).length,
                  total: guests.length,
                })
              : t('watchParty.noGuests')}
          </p>
        )}
      </div>
    </>
  );
}

/** Lets everyone vote, or the host pick again. It can go with another change in the room. */
function ModeButton({
  voting,
  busy,
  autoFocus,
  onSwitch,
}: {
  voting: boolean;
  busy: boolean;
  autoFocus: boolean;
  onSwitch: () => void;
}) {
  const t = useT();
  const onFocused = useFocusHeir(MODE_KEY);
  const Icon = voting ? Crown : Vote;
  return (
    <Button
      focusKey={MODE_KEY}
      className="party-button"
      aria-busy={busy}
      autoFocus={autoFocus}
      onFocused={onFocused}
      onClick={onSwitch}
    >
      <Icon size={28} aria-hidden="true" />
      {t(voting ? 'watchParty.mode.host_pick' : 'watchParty.openVoting')}
    </Button>
  );
}

/** Nothing is up next: who can change that. */
function Nothing({ room }: { room: RoomSnapshot }) {
  const t = useT();
  const host = room.members?.find((member) => member.is_host)?.display_name;
  return (
    <>
      <h2>{t('watchParty.nothingOn')}</h2>
      <p className="party-lead">
        {room.self_can_manage_room
          ? t('watchParty.nothingOn.host')
          : t('watchParty.nothingOn.guest', { host: host ?? t('watchParty.theHost') })}
      </p>
    </>
  );
}

/**
 * What the room is about: the title that is up next or playing, what it can vote for, or that there is
 * nothing yet. The buttons under it stay where they are while that changes, and so does their focus.
 * `opening`: the page's first focus is still open, and goes to what stands first here.
 */
function Stage({
  room,
  contentId,
  voting,
  live: { suggestions, setMode, setReady, vote, removeSuggestion, putUpNext },
  opening,
}: {
  room: RoomSnapshot;
  contentId: string | undefined;
  voting: boolean;
  live: ReturnType<typeof useRoom>;
  opening: boolean;
}) {
  const t = useT();
  const can = useWatchParty();
  const manages = room.self_can_manage_room;
  const lobby = room.phase !== 'playing';
  const suggested = suggestions !== undefined && suggestions.length > 0;
  const votes = voting && (suggested || !suggestions);

  const offersReady = can?.lobby_ready === true && contentId !== undefined && lobby && !manages;
  const offersList = suggested && lobby && !voting;
  // Not before the suggestions are there, which come before it, for the focus too.
  const offersMode =
    can?.selection_mode_switch === true && manages && !contentId && !(voting && !suggestions);
  return (
    <FocusGroup
      focusKey="party-stage"
      enterable={(voting && suggested) || offersReady || offersList || offersMode}
      className={`party-stage ${contentId ? 'party-title' : votes ? 'party-vote' : 'party-empty'}`}
      data-testid={contentId ? 'party-title' : 'party-stage'}
    >
      {contentId ? (
        <Title room={room} contentId={contentId} />
      ) : !voting ? (
        <Nothing room={room} />
      ) : votes ? (
        <>
          <h2>
            {t('watchParty.suggestions')} <span>· {t('watchParty.suggestions.ranked')}</span>
          </h2>
          {suggestions ? (
            <SuggestionList
              room={room}
              suggestions={suggestions}
              voting
              autoFocus={opening}
              onChoose={vote}
              onRemove={removeSuggestion}
            />
          ) : (
            <SuggestionListSkeleton />
          )}
        </>
      ) : (
        <>
          <h2>{t('watchParty.voting')}</h2>
          <p className="party-lead">{t('watchParty.voting.lead')}</p>
        </>
      )}
      <div className="party-actions">
        {/* Also while the next title loads, so that the focus stays where it is. */}
        {offersReady ? (
          <Ready
            ready={guestsOf(room).some((member) => member.is_self && member.lobby_ready)}
            autoFocus={opening}
            onChange={setReady}
          />
        ) : null}
        {offersList ? (
          <SuggestionsButton
            room={room}
            suggestions={suggestions}
            autoFocus={opening}
            onChoose={manages ? ({ content_id }) => putUpNext(content_id) : undefined}
            onRemove={removeSuggestion}
          />
        ) : null}
        {offersMode ? (
          <ModeButton
            voting={voting}
            busy={setMode.isPending}
            autoFocus={opening}
            onSwitch={() => {
              if (!setMode.isPending) setMode.mutate(voting ? 'host_pick' : 'vote');
            }}
          />
        ) : null}
      </div>
    </FocusGroup>
  );
}

/** The code, and for the host, whom the server gives the room's address, that address to scan. */
function Invitation({ room }: { room: RoomSnapshot }) {
  const t = useT();
  const { baseUrl } = useSilo();
  const { invite_path: path } = room;
  return (
    <section className="party-invite" data-testid="party-invite">
      <div>
        <h2>{t('watchParty.invite')}</h2>
        <p className="party-lead">
          {t(path ? 'watchParty.invite.scan' : 'watchParty.invite.code')}
        </p>
        <h1 className="party-code" aria-label={t('watchParty.codeIs', { code: room.code })}>
          {room.code}
        </h1>
      </div>
      {path ? (
        <QrCode value={inviteAddress(baseUrl, path)} label={t('watchParty.invite.qrLabel')} />
      ) : null}
    </section>
  );
}

function People({ room }: { room: RoomSnapshot }) {
  const t = useT();
  const members = room.members ?? [];
  const more = members.length - SHOWN_PEOPLE;
  return (
    <section className="party-people" data-testid="party-people">
      <h2>{t('watchParty.people', { count: room.member_count })}</h2>
      <ul>
        {members.slice(0, SHOWN_PEOPLE).map((member) => {
          // While the room plays, nobody waits for anyone to be ready.
          const ready = room.phase === 'lobby' && member.lobby_ready;
          return (
            <li key={`${member.user_id}:${member.profile_id}`}>
              <span className="avatar" aria-hidden="true">
                {initials(member.display_name)}
              </span>
              <span className="party-person">
                <span className="party-person-name">
                  {member.is_self
                    ? t('watchParty.you', { name: member.display_name })
                    : member.display_name}
                </span>
                <span className="party-person-state">
                  {ready ? <Check size={22} aria-hidden="true" /> : null}
                  {t(ready ? 'watchParty.person.ready' : 'watchParty.person.connected')}
                  {member.is_host ? (
                    <span className="party-host">{t('watchParty.host')}</span>
                  ) : null}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {more > 0 ? (
        <p className="party-lead">{t('watchParty.morePeople', { count: more })}</p>
      ) : null}
    </section>
  );
}

/** "End the party?", as it ends for everyone. Cancel has the focus first. */
function EndDialog({
  busy,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  useReturnFocus();
  useEffect(() => {
    void setFocus(CANCEL_KEY);
  }, []);
  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey="party-end-dialog"
        boundary
        autoRestoreFocus={false}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="party-end-title"
        data-testid="party-end-dialog"
      >
        <h2 id="party-end-title">{t('watchParty.end.title')}</h2>
        <p>{t('watchParty.end.lead')}</p>
        <div className="dialog-actions">
          <Focusable focusKey={CANCEL_KEY} className="btn" onClick={onCancel}>
            {t('watchParty.end.cancel')}
          </Focusable>
          <Focusable
            focusKey="party-end-confirm"
            className="btn danger"
            aria-busy={busy}
            onClick={onConfirm}
          >
            {t('watchParty.end.confirm')}
          </Focusable>
        </div>
      </FocusGroup>
    </div>
  );
}

/** What stands in the room's place once it can no longer be followed, with the way back. */
function RoomOver({
  reason,
  onRejoin,
  onLeave,
}: {
  reason: RoomEnd;
  onRejoin: () => void;
  onLeave: () => void;
}) {
  const t = useT();
  useBackHandler(onLeave);
  const elsewhere = reason === 'replaced';
  return (
    <main className="party-room" data-testid="party-over">
      <section className="party-stage party-empty party-over">
        <h2>{t(`watchParty.over.${reason}`)}</h2>
        <p className="party-lead">
          {t(elsewhere ? 'watchParty.over.replaced.lead' : 'watchParty.over.lead')}
        </p>
        {elsewhere ? (
          <Button focusKey="party-rejoin" className="party-button" autoFocus onClick={onRejoin}>
            {t('watchParty.rejoin')}
          </Button>
        ) : null}
        <Button
          focusKey="party-back"
          className="party-button"
          autoFocus={!elsewhere}
          onClick={onLeave}
        >
          {t('watchParty.back')}
        </Button>
      </section>
    </main>
  );
}

/** Whether `value` is true, and has been for `ms`. */
function useLasting(value: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(() => setLasting(true), ms);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [value, ms]);
  return lasting;
}

/** The room while it can be followed. */
function OpenRoom({
  room,
  live,
  onLeave,
}: {
  room: RoomSnapshot;
  live: ReturnType<typeof useRoom>;
  onLeave: () => void;
}) {
  const t = useT();
  const [ending, setEnding] = useState(false);
  useBackHandler(() => (ending ? setEnding(false) : onLeave()));

  const { connection, suggestions, endParty } = live;
  // Until the viewer acts, or the suggestions, which come last, are there: deferred by a render, so
  // that they still count. What a later change in the room brings leaves the focus where it is.
  const [acted, setActed] = useState(false);
  const opened = useDeferredValue(suggestions !== undefined, false);
  const opening = !acted && !opened;

  const { selection_mode: mode } = room;
  const playing = room.phase === 'playing';
  const voting = mode === 'vote' && !playing;
  // What a room that votes has played last is no answer to what comes next.
  const contentId = voting ? undefined : room.selected_content_id;
  const hostAway = useLasting(!room.host_connected && !room.self_can_manage_room, HOST_AWAY_MS);
  const open = hostAway ? 'hostAway' : playing ? 'playing' : voting ? 'voting' : 'live';
  const state = connection === 'connected' ? open : connection;
  const ModeIcon = mode === 'vote' ? Vote : Crown;
  return (
    <main className="party-room" data-testid="party-room" onKeyDownCapture={() => setActed(true)}>
      <header className="party-strip">
        <p className="party-state" data-state={state}>
          {t(`watchParty.state.${state}`, { count: room.member_count })}
        </p>
        <p className="party-strip-mode">
          <ModeIcon size={28} aria-hidden="true" />
          {t(`watchParty.mode.${mode}`)}
        </p>
        <Button focusKey="party-leave" className="party-button" onClick={onLeave}>
          <LogOut size={28} aria-hidden="true" />
          {t('watchParty.leave')}
        </Button>
        {room.self_can_manage_room ? (
          <Button
            focusKey="party-end"
            className="party-button danger"
            onClick={() => setEnding(true)}
          >
            {t('watchParty.end')}
          </Button>
        ) : null}
      </header>
      <div className="party-body" data-title={contentId !== undefined}>
        <Stage room={room} contentId={contentId} voting={voting} live={live} opening={opening} />
        <Invitation room={room} />
        <People room={room} />
      </div>
      {ending ? (
        <EndDialog
          busy={endParty.isPending}
          onCancel={() => setEnding(false)}
          onConfirm={() => {
            if (!endParty.isPending) endParty.mutate(undefined, { onSuccess: onLeave });
          }}
        />
      ) : null}
    </main>
  );
}

/**
 * The room of a Watch Party: a strip with its state, the stage with what is on or suggested, the code
 * to invite with, and the people in it. Leaving it, by the button or Back, leads back to the start page.
 */
export function PartyRoomScreen({ roomId, onLeave }: { roomId: string; onLeave: () => void }) {
  const live = useRoom(roomId);
  // The host who ends the room is about to leave it, and may hear of its end before the answer.
  if (live.over && !live.endParty.isPending)
    return <RoomOver reason={live.over} onRejoin={live.rejoin} onLeave={onLeave} />;
  // For TypeScript: entering a room has put it into its entry before this page opens.
  if (!live.room) return null;
  return <OpenRoom room={live.room} live={live} onLeave={onLeave} />;
}
