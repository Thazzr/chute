import { useEffect, useState } from 'react';
import { NOTICE_MS } from '../../app/notice';
import { useLanguage, useT, type Language } from '../../i18n';
import { joinNames } from '../../i18n/names';
import { formatClock } from '../../playback/format';
import { useDelayedFlag } from '../../playback/osd/useDelayedFlag';
import { PlayerScreen } from '../../playback/PlayerScreen';
import type { RoomLead, RoomPlayer } from '../../playback/room';
import { useItemDetail } from '../detail/queries';
import { useLiveRoom, type PartySocket } from './party';
import { roomPosition, useRoomRead, useWatchParty, type RoomSnapshot } from './queries';
import { keepInStep, type Refusal } from './room/keepInStep';
import type { RoomActivity } from './room/roomConnection';

type T = ReturnType<typeof useT>;

/** Standing for less than this is no more to a viewer than a seek is. */
const CATCHING_UP_MS = 1000;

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

/** What somebody else did, or why a wish of the viewer was not sent. */
type Said = { activity: RoomActivity } | { refusal: Refusal };

const noticeText = (said: Said, t: T) =>
  'refusal' in said
    ? t(`watchParty.refused.${said.refusal}`)
    : t(`watchParty.did.${said.activity.action}`, {
        name: said.activity.actor_name,
        time: formatClock(said.activity.position_seconds),
      });

/** The player for the title `room` plays when this opens; for another title another one is opened. */
function InStepPlayer({
  room,
  socket,
  contentId,
  fileId,
  position,
  onExit,
}: {
  room: RoomSnapshot;
  socket: PartySocket;
  contentId: string;
  fileId: string;
  position: number;
  onExit: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const [opened] = useState({ contentId, fileId, position });
  const title = useItemDetail(opened.contentId).data?.title ?? '';
  const [gettingIntoStep, setGettingIntoStep] = useState(false);
  const catchingUp = useDelayedFlag(gettingIntoStep, CATCHING_UP_MS, 0);
  const [said, setSaid] = useState<Said>();
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [said]);
  // Known by now: what the server can do decided whether there is a party.
  const can = useWatchParty();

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
    <PlayerScreen
      contentId={opened.contentId}
      title={title}
      onExit={onExit}
      // Never asked for: what follows a title is the room's to say.
      onEpisode={onExit}
      room={{
        fileId: opened.fileId,
        position: opened.position,
        canSeek: room.self_can_seek,
        paused: room.is_paused,
        cue: waitText(room, catchingUp, t, lang),
        notice: said && noticeText(said, t),
        join,
      }}
    />
  );
}

/** Plays what the room plays, in step with everyone in it. */
export function PartyPlayer({ roomId, onExit }: { roomId: string; onExit: () => void }) {
  const { room, socket } = useLiveRoom(roomId);
  const { dataUpdatedAt } = useRoomRead(roomId);
  // For TypeScript: the app is connected to the room, and a room that plays has both.
  if (!room?.selected_content_id || !room.selected_file_id || !socket) return null;
  return (
    <InStepPlayer
      room={room}
      socket={socket}
      contentId={room.selected_content_id}
      fileId={room.selected_file_id}
      position={roomPosition(room, dataUpdatedAt)}
      onExit={onExit}
    />
  );
}
