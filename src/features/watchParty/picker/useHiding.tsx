import { EyeOff } from 'lucide-react';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { focusPlace, type FocusPlace } from '../../../app/nav';
import { ActionNotice, useNotify } from '../../../app/notice';
import { useT } from '../../../i18n';
import { cardTitle } from '../../../ui/media';
import { ChoiceDialog } from '../../detail/ChoiceDialog';
import { useLiveRoom } from '../party';
import { useReader, useWatchParty, watchPartyRoomKey } from '../queries';
import type { usePicker } from './queries';
import { isHidden, withoutCard, type Picker, type PickerCardAt } from './rows';

interface Hidden {
  card: PickerCardAt;
  /** Whether the server has hidden it. */
  done: Promise<boolean>;
  place: FocusPlace;
}

/**
 * Hides a title in a row of the picker, for this profile alone, with the menu and the notice the cards
 * of Home have. The card goes at once. The picker is then read again, and what it says stands where
 * the room has not answered.
 */
export function useHiding(roomId: string, picker: ReturnType<typeof usePicker>) {
  const t = useT();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const { baseUrl, profileId } = useReader();
  const { socket } = useLiveRoom(roomId);
  const can = useWatchParty()?.party_upgrades === true;
  const [menu, setMenu] = useState<PickerCardAt | null>(null);
  const [hidden, setHidden] = useState<Hidden | null>(null);

  const write = async (card: PickerCardAt, hide: boolean) => {
    const done = await socket?.hide(card.shelf, card.item.content_id, hide);
    const read = picker.refetch();
    if (done !== undefined) return done;
    const { data, isSuccess } = await read;
    return isSuccess && isHidden(data, card) === hide;
  };
  const hide = async (card: PickerCardAt) => {
    const queryKey = [...watchPartyRoomKey(baseUrl, profileId, roomId), 'picker'];
    // An answer from before would bring the card back.
    await queryClient.cancelQueries({ queryKey });
    const before = queryClient.getQueriesData<Picker>({ queryKey });
    queryClient.setQueriesData<Picker>({ queryKey }, (data) => data && withoutCard(data, card));
    const done = await write(card, true);
    if (!done) {
      before.forEach(([key, data]) => queryClient.setQueryData(key, data));
      notify(t('watchParty.failed'));
    }
    return done;
  };
  const undo = async ({ card, done }: Hidden) => {
    // In order, and one that was not hidden is back already.
    if ((await done) && !(await write(card, false))) notify(t('watchParty.failed'));
  };

  return {
    /** Opens the menu of a card, where the server can hide. Stable, for the cards of a row. */
    openMenu: can ? setMenu : undefined,
    overlay: (
      <>
        {menu ? (
          <ChoiceDialog
            testId="card-menu"
            label={cardTitle(menu.item)}
            title={cardTitle(menu.item)}
            choices={[
              {
                key: 'party-hide',
                label: t('watchParty.picker.hide'),
                icon: <EyeOff size={28} aria-hidden="true" />,
                onSelect: () => {
                  setMenu(null);
                  // One task later the focus is on the card again, whose place the notice gives it to.
                  setTimeout(
                    () => setHidden({ card: menu, place: focusPlace(), done: hide(menu) }),
                    0,
                  );
                },
              },
            ]}
            onClose={() => setMenu(null)}
          />
        ) : null}
        {hidden ? (
          <ActionNotice
            key={hidden.card.item.content_id}
            text={t('watchParty.picker.hidden')}
            label={t('home.remove.undo')}
            place={hidden.place}
            onAction={() => void undo(hidden)}
            onClose={() => setHidden(null)}
          />
        ) : null}
      </>
    ),
  };
}
