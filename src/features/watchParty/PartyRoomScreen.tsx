import {
  Check,
  Clapperboard,
  Crown,
  LogOut,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Vote,
  type LucideIcon,
} from 'lucide-react';
import { useDeferredValue, useEffect, useState } from 'react';
import {
  Focusable,
  FocusGroup,
  doesFocusableExist,
  isInside,
  moveFocusTo,
  setFocus,
  useBackHandler,
  useFocusHeir,
  useReturnFocus,
  type ArrowHandler,
} from '../../app/nav';
import { useSilo } from '../../app/SiloContext';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { formatClock } from '../../playback/format';
import { QrCode } from '../auth/SignInScreen';
import { DetailBackdrop } from '../detail/DetailHero';
import { useItemDetail } from '../detail/queries';
import { inviteAddress } from './invite';
import { useRoom } from './party';
import { PeoplePanel } from './people';
import { pickerWay } from './picker/choice';
import { useWatchParty, type RoomSnapshot } from './queries';
import type { RoomEnd } from './room/roomConnection';
import { RulesDialog, whoLeads } from './RulesDialog';
import {
  SUGGESTION_LIST_KEY,
  SuggestionList,
  SuggestionListSkeleton,
  SUGGESTIONS_BUTTON_KEY,
  SuggestionsButton,
} from './SuggestionList';
import { TitleFacts, TitleFactsSkeleton } from './TitleFacts';

export const START_KEY = 'party-start-for-all';
const RESTART_KEY = 'party-restart';
const WATCH_KEY = 'party-watch';
const STOP_KEY = 'party-stop';
const MODE_KEY = 'party-mode-switch';
const READY_KEY = 'party-ready';
const PICK_KEY = 'party-pick';
const RETRY_KEY = 'party-suggestions-retry';
const RULES_KEY = 'party-rules';
const LEAVE_KEY = 'party-leave';
const END_KEY = 'party-end';
const CANCEL_KEY = 'party-end-cancel';
/** What the stage can hold, from the top; with a title on it, from the left. */
const STAGE_KEYS = [
  SUGGESTION_LIST_KEY,
  START_KEY,
  RESTART_KEY,
  WATCH_KEY,
  STOP_KEY,
  READY_KEY,
  PICK_KEY,
  RETRY_KEY,
  SUGGESTIONS_BUTTON_KEY,
  MODE_KEY,
];
/** A browser that loses the room is back sooner than this. */
const HOST_AWAY_MS = 3000;

/**
 * The controls of the room in lines, as they are on the screen: the strip, then the stage, with a line
 * per control, or with as many beside each other as fit under a title.
 */
function controlLines(titled: boolean): string[][] {
  const lines = [[RULES_KEY, LEAVE_KEY, END_KEY].filter(doesFocusableExist)];
  let last: unknown;
  for (const key of STAGE_KEYS.filter(doesFocusableExist)) {
    const line = titled
      ? document.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.offsetTop
      : key;
    if (line !== last) lines.push([]);
    lines[lines.length - 1]!.push(key);
    last = line;
  }
  return lines;
}

/** The suggestion one sees next: coming from below the last in sight, from above the first. */
function suggestionInSight(fromBelow: boolean): string | undefined {
  const list = document.querySelector('.party-suggestions')!;
  const { top, bottom } = list.getBoundingClientRect();
  const keys = [...list.querySelectorAll<HTMLElement>('.line-row')]
    .filter((row) => {
      const box = row.getBoundingClientRect();
      const middle = (box.top + box.bottom) / 2;
      return middle >= top && middle <= bottom;
    })
    .map((row) => row.dataset.focusKey);
  return fromBelow ? keys[keys.length - 1] : keys[0];
}

/** A search by distance would go from the stage past the code and the people to the end of the strip. */
function roomArrows(titled: boolean): ArrowHandler {
  return (direction, fromKey) => {
    const lines = controlLines(titled);
    const step = direction === 'up' || direction === 'left' ? -1 : 1;
    const isHere = (key: string) => key === fromKey || isInside(fromKey, key);
    const at = lines.findIndex((line) => line.some(isHere));
    const target =
      direction === 'up' || direction === 'down'
        ? lines[at + step]?.[0]
        : lines[at]?.[lines[at].findIndex(isHere) + step];
    const key = target === SUGGESTION_LIST_KEY ? suggestionInSight(step < 0) : target;
    if (key) moveFocusTo(key);
    return true;
  };
}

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

/** Something about what the room plays, for as long as that is the case. */
function PlayButton({
  focusKey,
  icon: Icon,
  label,
  busy,
  autoFocus,
  onClick,
}: {
  focusKey: string;
  icon: LucideIcon;
  label: string;
  busy?: boolean;
  autoFocus?: boolean;
  onClick: () => void;
}) {
  const onFocused = useFocusHeir(focusKey);
  return (
    <Button
      focusKey={focusKey}
      className="party-button"
      aria-busy={busy}
      autoFocus={autoFocus}
      onFocused={onFocused}
      onClick={onClick}
    >
      <Icon size={28} aria-hidden="true" />
      {label}
    </Button>
  );
}

/** Leads to the titles to choose from. It goes when the room starts to play. */
function PickButton({
  way,
  autoFocus,
  onPick,
}: {
  way: 'pick' | 'change' | 'suggest';
  autoFocus: boolean;
  onPick: () => void;
}) {
  const t = useT();
  const onFocused = useFocusHeir(PICK_KEY);
  return (
    <Button
      focusKey={PICK_KEY}
      className="party-button"
      autoFocus={autoFocus}
      onFocused={onFocused}
      onClick={onPick}
    >
      <Clapperboard size={28} aria-hidden="true" />
      {t(way === 'pick' ? 'watchParty.pick' : `watchParty.pick.${way}`)}
    </Button>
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
        <TitleFactsSkeleton />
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
      {t(voting ? 'watchParty.closeVoting' : 'watchParty.openVoting')}
    </Button>
  );
}

/** Reads the suggestions again. It goes once they are there. */
function RetryButton({
  unread: { busy, retry },
  autoFocus,
}: {
  unread: NonNullable<ReturnType<typeof useRoom>['unread']>;
  autoFocus: boolean;
}) {
  const t = useT();
  const onFocused = useFocusHeir(RETRY_KEY);
  return (
    <Button
      focusKey={RETRY_KEY}
      className="party-button"
      aria-busy={busy}
      autoFocus={autoFocus}
      onFocused={onFocused}
      onClick={retry}
    >
      {t('common.retry')}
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
  live: {
    suggestions,
    unread,
    setMode,
    setReady,
    startForAll,
    stopForAll,
    vote,
    removeSuggestion,
    putUpNext,
  },
  opening,
  onPick,
  onWatch,
}: {
  room: RoomSnapshot;
  contentId: string | undefined;
  voting: boolean;
  live: ReturnType<typeof useRoom>;
  opening: boolean;
  onPick: () => void;
  onWatch: () => void;
}) {
  const t = useT();
  const can = useWatchParty();
  const manages = room.self_can_manage_room;
  const lobby = room.phase !== 'playing';
  const suggested = suggestions !== undefined && suggestions.length > 0;
  const votes = voting && (suggested || (!suggestions && !unread));
  const lost = lobby ? unread : undefined;

  // Nobody who is not ready holds it back, as on the web: the room waits once it plays.
  const offersStart = manages && lobby && (voting ? suggested : contentId !== undefined);
  /** Where this party has left the title. In a vote nothing is up next yet. */
  const resumeAt = !voting && can?.party_upgrades ? room.resume_position_seconds : undefined;
  const offersStop = can?.stop_playback === true && manages && !lobby;
  const offersReady = can?.lobby_ready === true && contentId !== undefined && lobby && !manages;
  const offersList = suggested && lobby && !voting;
  // Not before the suggestions are there, which come before the buttons, for the focus too.
  const settled = !voting || suggestions !== undefined || unread !== undefined;
  const way = settled ? pickerWay(room, can) : null;
  const offersMode = can?.selection_mode_switch === true && manages && !contentId && settled;
  return (
    <FocusGroup
      focusKey="party-stage"
      enterable={
        (voting && suggested) ||
        !lobby ||
        offersStart ||
        offersReady ||
        way !== null ||
        lost !== undefined ||
        offersList ||
        offersMode
      }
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
              autoFocus={opening && !offersStart}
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
          {lost ? null : <p className="party-lead">{t('watchParty.voting.lead')}</p>}
        </>
      )}
      {lost ? (
        <p className="party-lead error" role="alert">
          {t('watchParty.suggestions.error')}
        </p>
      ) : null}
      <div className="party-actions">
        {offersStart ? (
          <PlayButton
            focusKey={START_KEY}
            icon={Play}
            label={
              voting
                ? t('watchParty.startLeading')
                : resumeAt === undefined
                  ? t('watchParty.startForAll')
                  : t('watchParty.resumeAt', { time: formatClock(resumeAt) })
            }
            busy={startForAll.isPending}
            autoFocus={opening}
            onClick={() =>
              startForAll.run(
                voting ? suggestions?.[0] : resumeAt === undefined ? undefined : 'resume',
              )
            }
          />
        ) : null}
        {offersStart && resumeAt !== undefined ? (
          <PlayButton
            focusKey={RESTART_KEY}
            icon={RotateCcw}
            label={t('watchParty.fromBeginning')}
            busy={startForAll.isPending}
            onClick={() => startForAll.run(undefined)}
          />
        ) : null}
        {lobby ? null : (
          <PlayButton
            focusKey={WATCH_KEY}
            icon={Play}
            label={t('watchParty.watchAlong')}
            autoFocus={opening}
            onClick={onWatch}
          />
        )}
        {offersStop ? (
          <PlayButton
            focusKey={STOP_KEY}
            icon={Square}
            label={t('watchParty.stopForAll')}
            busy={stopForAll.isPending}
            onClick={() => stopForAll.run()}
          />
        ) : null}
        {/* Also while the next title loads, so that the focus stays where it is. */}
        {offersReady ? (
          <Ready
            ready={guestsOf(room).some((member) => member.is_self && member.lobby_ready)}
            autoFocus={opening}
            onChange={setReady}
          />
        ) : null}
        {way ? <PickButton way={way} autoFocus={opening} onPick={onPick} /> : null}
        {lost ? <RetryButton unread={lost} autoFocus={opening} /> : null}
        {offersList ? (
          <SuggestionsButton
            room={room}
            suggestions={suggestions}
            autoFocus={opening}
            onChoose={
              manages ? ({ content_id }, onDone) => putUpNext.run(content_id, onDone) : undefined
            }
            onRemove={removeSuggestion}
          />
        ) : null}
        {offersMode ? (
          <ModeButton
            voting={voting}
            busy={setMode.isPending}
            autoFocus={opening}
            onSwitch={() => setMode.run(voting ? 'host_pick' : 'vote')}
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
  return (
    <PeoplePanel
      title={t('watchParty.people', { count: room.member_count })}
      lead={room.self_can_manage_room ? undefined : t(whoLeads(room))}
      people={room.members ?? []}
      room={room}
      testId="party-people"
    >
      {(member) => {
        // While the room plays, nobody waits for anyone to be ready.
        const ready = room.phase === 'lobby' && member.lobby_ready;
        return (
          <>
            {ready ? <Check size={22} aria-hidden="true" /> : null}
            {t(ready ? 'watchParty.person.ready' : 'watchParty.person.connected')}
            {member.is_host ? <span className="party-host">{t('watchParty.host')}</span> : null}
          </>
        );
      }}
    </PeoplePanel>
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
  onPick,
  onWatch,
  onLeave,
}: {
  room: RoomSnapshot;
  live: ReturnType<typeof useRoom>;
  onPick: () => void;
  onWatch: () => void;
  onLeave: () => void;
}) {
  const t = useT();
  const [dialog, setDialog] = useState<'rules' | 'end' | null>(null);
  const closeDialog = () => setDialog(null);
  useBackHandler(() => (dialog ? closeDialog() : onLeave()));

  const { connection, suggestions, unread, endParty } = live;
  // Until the viewer acts, or the suggestions, which come last, are there: deferred by a render, so
  // that they still count. What a later change in the room brings leaves the focus where it is.
  const [acted, setActed] = useState(false);
  const opened = useDeferredValue(suggestions !== undefined || unread !== undefined, false);
  const opening = !acted && !opened;
  const act = () => setActed(true);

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
    <main
      data-testid="party-room"
      onKeyDownCapture={act}
      onMouseMoveCapture={act}
      onMouseDownCapture={act}
    >
      <FocusGroup
        focusKey="party-room"
        className="party-room"
        onArrow={roomArrows(contentId !== undefined)}
      >
        <header className="party-strip">
          <p className="party-state" data-state={state}>
            {t(`watchParty.state.${state}`, { count: room.member_count })}
          </p>
          <p className="party-strip-mode">
            <ModeIcon size={28} aria-hidden="true" />
            {t(`watchParty.mode.${mode}`)}
          </p>
          {room.self_can_manage_room ? (
            <Button
              focusKey={RULES_KEY}
              className="party-button"
              aria-haspopup="dialog"
              onClick={() => setDialog('rules')}
            >
              <SlidersHorizontal size={28} aria-hidden="true" />
              {t('watchParty.rules')}
            </Button>
          ) : null}
          <Button focusKey={LEAVE_KEY} className="party-button" onClick={onLeave}>
            <LogOut size={28} aria-hidden="true" />
            {t('watchParty.leave')}
          </Button>
          {room.self_can_manage_room ? (
            <Button
              focusKey={END_KEY}
              className="party-button danger"
              onClick={() => setDialog('end')}
            >
              {t('watchParty.end')}
            </Button>
          ) : null}
        </header>
        <div className="party-body" data-title={contentId !== undefined}>
          <Stage
            room={room}
            contentId={contentId}
            voting={voting}
            live={live}
            opening={opening}
            onPick={onPick}
            onWatch={onWatch}
          />
          <Invitation room={room} />
          <People room={room} />
        </div>
      </FocusGroup>
      {dialog === 'rules' ? <RulesDialog room={room} live={live} onClose={closeDialog} /> : null}
      {dialog === 'end' ? (
        <EndDialog
          busy={endParty.isPending}
          onCancel={closeDialog}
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
export function PartyRoomScreen({
  roomId,
  onPick,
  onWatch,
  onLeave,
}: {
  roomId: string;
  /** Opens the titles to choose from, for the host to put one up next and for the others to suggest. */
  onPick: () => void;
  /** Opens the player for what the room plays, which the viewer has left. */
  onWatch: () => void;
  onLeave: () => void;
}) {
  const live = useRoom(roomId);
  // The host who ends the room is about to leave it, and may hear of its end before the answer.
  if (live.over && !live.endParty.isPending)
    return <RoomOver reason={live.over} onRejoin={live.rejoin} onLeave={onLeave} />;
  // For TypeScript: entering a room has put it into its entry before this page opens.
  if (!live.room) return null;
  return (
    <OpenRoom room={live.room} live={live} onPick={onPick} onWatch={onWatch} onLeave={onLeave} />
  );
}
