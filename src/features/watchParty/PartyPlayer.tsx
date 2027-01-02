import { useEffect, useEffectEvent, useState } from 'react';
import { NOTICE_MS } from '../../app/notice';
import { useLanguage, useT, type Language } from '../../i18n';
import { joinNames } from '../../i18n/names';
import { formatClock } from '../../playback/format';
import { useDelayedFlag } from '../../playback/osd/useDelayedFlag';
import { PlayerScreen } from '../../playback/PlayerScreen';
import type { RoomLead, RoomPlayer } from '../../playback/room';
import { isEpisodeDetail } from '../detail/info';
import { useItemDetail } from '../detail/queries';
import { NextForAll, type UpNext } from './NextForAll';
import { useLiveRoom, useReplacement, type PartySocket } from './party';
import { PeopleMenu } from './PeopleMenu';
import { roomPosition, useRoomRead, useWatchParty, type RoomSnapshot } from './queries';
import { keepInStep, type Refusal } from './room/keepInStep';
import type { RoomActivity } from './room/roomConnection';

type T = ReturnType<typeof useT>;

/** Standing for less than this is no more to a viewer than a seek is. */
const CATCHING_UP_MS = 1000;

/** The server sees within a few seconds that a title is over. Without a word from it until then there is none. */
const NEXT_IN_MS = 10_000;

/** What the player waits for when it is not its own stream; nothing while it waits for nothing. */
export function waitText(
  { playback_state: state, members = [] }: RoomSnapshot,
  catchingUp: boolean,
  t: T,
  lang: Language,
): string | undefined {
  if (state !== 'waiting') return catchingUp ? t('watchParty.catchingUp') : undefined;
  const names = members
    .filter((member) => member.is_syncing && !member.is_self)
    .map((member) => member.display_name);
  if (names.length === 0) return t('watchParty.startsSoon');
  if (names.length > 2) return t('watchParty.waitingForMany', { count: names.length });
  return t('watchParty.waitingFor', { names: joinNames(names, lang) });
}

/** What somebody else did, why a wish of the viewer was not sent, or that the file is another one. */
type Said = { activity: RoomActivity } | { refusal: Refusal } | 'anotherVersion';

const noticeText = (said: Said, t: T) => {
  if (said === 'anotherVersion') return t('watchParty.anotherVersion');
  return 'refusal' in said
    ? t(`watchParty.refused.${said.refusal}`)
    : t(`watchParty.did.${said.activity.action}`, {
        name: said.activity.actor_name,
        time: formatClock(said.activity.position_seconds),
      });
};

/**
 * What the room has announced as its next title, until it begins: the word that it does comes a moment
 * before, and the picture still stands then.
 */
function useAnnounced(room: RoomSnapshot, { secondsUntil }: PartySocket) {
  const [upNext, setUpNext] = useState<UpNext | undefined>(room.up_next);
  if (room.up_next && room.up_next !== upNext) setUpNext(room.up_next);
  const beginsAt = upNext && !room.up_next ? room.anchor_updated_at : undefined;
  useEffect(() => {
    if (beginsAt === undefined) return;
    const timer = setTimeout(() => setUpNext(undefined), (secondsUntil(beginsAt) ?? 0) * 1000);
    return () => clearTimeout(timer);
  }, [beginsAt, secondsUntil]);
  return upNext && { upNext, startsAt: beginsAt ?? upNext.starts_at };
}

/** The player for one title of the room; another title gets one of its own. */
function InStepPlayer({
  room,
  socket,
  contentId,
  fileId,
  position,
  anotherVersion,
  onExit,
}: {
  room: RoomSnapshot;
  socket: PartySocket;
  contentId: string;
  fileId: string;
  position: number;
  /** In place of the one of the same title that played until now. */
  anotherVersion: boolean;
  onExit: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const detail = useItemDetail(contentId).data;
  const announced = useAnnounced(room, socket);
  const [gettingIntoStep, setGettingIntoStep] = useState(false);
  const catchingUp = useDelayedFlag(gettingIntoStep, CATCHING_UP_MS, 0);
  const [said, setSaid] = useState<Said | undefined>(anotherVersion ? 'anotherVersion' : undefined);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const replace = useReplacement(room);
  // Known by now: what the server can do decided whether there is a party.
  const can = useWatchParty();
  // An episode can be followed by the next one for everybody, which is the room's to say.
  const [ended, setEnded] = useState(false);
  const mayGoOn = can?.party_upgrades && detail && isEpisodeDetail(detail);
  const leave = useEffectEvent(onExit);
  useEffect(() => {
    if (!ended) return;
    const timer = setTimeout(() => leave(), NEXT_IN_MS);
    return () => clearTimeout(timer);
  }, [ended]);

  const join = (player: RoomPlayer): RoomLead => {
    const step = keepInStep(socket, player, (status) => setGettingIntoStep(status.gettingIntoStep));
    socket.follow({
      onState: step.onState,
      onSnapshot: step.onSnapshot,
      onCommand: step.onCommand,
      onClock: step.onClock,
      onActivity: (activity) => setSaid({ activity }),
    });
    const tell = (refusal: Refusal | undefined) => refusal && setSaid({ refusal });
    return {
      attach: step.attach,
      play: () => void tell(step.play()),
      pause: () => void tell(step.pause()),
      seek: (to, skipped) => {
        const told = can?.party_upgrades && (skipped === 'intro' || skipped === 'recap');
        tell(step.seek(to, told ? `skip_${skipped}` : undefined));
      },
      get seekTarget() {
        return step.seekTarget;
      },
      stop: step.stop,
    };
  };
  return (
    <>
      <PlayerScreen
        contentId={contentId}
        title={detail?.title ?? ''}
        onExit={onExit}
        onEnded={mayGoOn ? () => setEnded(true) : undefined}
        // Never asked for: what follows a title is the room's to say.
        onEpisode={onExit}
        room={{
          fileId,
          position,
          canSeek: room.self_can_seek,
          paused: room.is_paused,
          cue: ended ? t('player.loading') : waitText(room, catchingUp, t, lang),
          notice: said && noticeText(said, t),
          covered: announced !== undefined,
          preparation: () => {
            const upNext = socket.room()?.up_next;
            return upNext && { room_id: room.room_id, transition_id: upNext.transition_id };
          },
          join,
          replace,
          people: (onSide) => <PeopleMenu room={room} onSide={onSide} />,
        }}
      />
      {announced ? (
        <NextForAll
          {...announced}
          roomId={room.room_id}
          contentId={contentId}
          socket={socket}
          onExit={onExit}
        />
      ) : null}
    </>
  );
}

/** Plays what the room plays, in step with everyone in it. */
export function PartyPlayer({ roomId, onExit }: { roomId: string; onExit: () => void }) {
  const { room, socket } = useLiveRoom(roomId);
  const { dataUpdatedAt } = useRoomRead(roomId);
  const [latest, setLatest] = useState({ room, anotherVersion: false });
  if (room && room.selection_revision !== latest.room?.selection_revision) {
    const anotherVersion =
      room.selected_content_id === latest.room?.selected_content_id &&
      room.selected_file_id !== latest.room?.selected_file_id;
    setLatest({ room, anotherVersion });
  }
  // A room that has stopped closes the player in a moment, and must not open one for what is up next.
  if (room?.phase !== 'playing') return null;
  // For TypeScript: the app is connected to the room, and a room that plays has both.
  if (!room.selected_content_id || !room.selected_file_id || !socket) return null;
  return (
    <InStepPlayer
      key={room.selection_revision}
      room={room}
      socket={socket}
      contentId={room.selected_content_id}
      fileId={room.selected_file_id}
      position={roomPosition(room, dataUpdatedAt)}
      anotherVersion={latest.anotherVersion}
      onExit={onExit}
    />
  );
}
