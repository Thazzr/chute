import { useT, type MessageKey } from '../../i18n';
import { ChoiceDialog, type Choice } from '../detail/ChoiceDialog';
import type { useRoom } from './party';
import { useWatchParty, type RoomSnapshot } from './queries';

/** What guests may do about the playback. To pause, but not to seek, is the grant of older servers. */
type GuestsMay = 'nothing' | 'pause' | 'everything';
const guestsMay = (room: RoomSnapshot): GuestsMay =>
  room.guest_control_policy === 'host_only'
    ? 'nothing'
    : room.guests_can_seek
      ? 'everything'
      : 'pause';

/** Who leads, in the words for a guest. */
const LEADS: Record<GuestsMay, MessageKey> = {
  nothing: 'watchParty.leads.host',
  pause: 'watchParty.rules.pause',
  everything: 'watchParty.leads.everyone',
};
export const whoLeads = (room: RoomSnapshot) => LEADS[guestsMay(room)];

/**
 * What the host decides about the room, as switches that act at once and show what the room then says.
 * Who has given guests the pause alone is told so, and OK gives them the rest.
 */
export function RulesDialog({
  room,
  live: { setRules, setPolicy },
  onClose,
}: {
  room: RoomSnapshot;
  live: Pick<ReturnType<typeof useRoom>, 'setRules' | 'setPolicy'>;
  onClose: () => void;
}) {
  const t = useT();
  const upgrades = useWatchParty()?.party_upgrades === true;
  const may = guestsMay(room);
  const everything = may === 'everything';
  const choices: Choice[] = [];
  if (!upgrades) {
    const granted = may !== 'nothing';
    choices.push({
      key: 'party-rule-pause',
      label: t('watchParty.rules.pause'),
      on: granted,
      onSelect: () => setPolicy.run(granted ? 'host_only' : 'guest_play_pause'),
    });
  } else {
    choices.push({
      key: 'party-rule-controls',
      label: t('watchParty.rules.controls'),
      description: t(`watchParty.rules.controls.${may}`),
      on: everything,
      onSelect: () =>
        setRules.run({
          guest_control_policy: everything ? 'host_only' : 'guest_play_pause',
          guests_can_seek: !everything,
        }),
    });
    // In a vote the list says what comes next.
    if (room.selection_mode === 'host_pick')
      choices.push({
        key: 'party-rule-next',
        label: t('watchParty.rules.next'),
        on: room.auto_advance,
        onSelect: () => setRules.run({ auto_advance: !room.auto_advance }),
      });
  }
  return (
    <ChoiceDialog
      testId="party-rules"
      label={t('watchParty.rules')}
      title={t('watchParty.rules')}
      choices={choices}
      onClose={onClose}
    />
  );
}
