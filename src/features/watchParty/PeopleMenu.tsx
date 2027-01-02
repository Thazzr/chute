import { useEffect, type ReactNode } from 'react';
import { FocusGroup, releaseFocus, SelfFocusing, setFocus, useFocusable } from '../../app/nav';
import { useT } from '../../i18n';
import { useTextScale } from '../../ui/textScale';
import { PeopleList, PersonState, type Member, type PersonDoes } from './people';
import type { RoomSnapshot } from './queries';
import { whoLeads } from './RulesDialog';

const MENU_KEY = 'player-menu-people';
const LIST_KEY = 'player-menu-people-list';

/** One Up or Down press scrolls by one person (src/styles/watch-party.css). */
const PERSON_STEP = 72;

/** Has the focus as a whole, as nobody in it can be chosen: the keys scroll it, or leave the menu. */
function Scrolled({
  onSide,
  children,
}: {
  onSide: (direction: 'left' | 'right') => void;
  children: ReactNode;
}) {
  const step = PERSON_STEP * useTextScale();
  const { ref } = useFocusable<unknown, HTMLDivElement>({
    focusKey: LIST_KEY,
    onArrowPress: (direction) => {
      if (direction === 'left' || direction === 'right') onSide(direction);
      else ref.current!.scrollTop += direction === 'down' ? step : -step;
      return false;
    },
  });
  useEffect(() => void setFocus(LIST_KEY), []);
  return (
    <div ref={ref} className="party-menu" tabIndex={-1} data-focus-key={LIST_KEY}>
      {children}
    </div>
  );
}

/** What somebody's player is doing; of several things the one that keeps the others waiting first. */
function stateOf({ is_buffering, is_syncing, is_ready }: Member): PersonDoes {
  if (is_buffering) return 'buffering';
  if (is_syncing) return 'syncing';
  return is_ready ? 'ready' : 'connected';
}

/** Who is there, as a menu of the player, with the code for whoever still wants to join. */
export function PeopleMenu({
  room,
  onSide,
}: {
  room: RoomSnapshot;
  onSide: (direction: 'left' | 'right') => void;
}) {
  const t = useT();
  const title = t('watchParty.people', { count: room.member_count });
  useEffect(() => () => releaseFocus(MENU_KEY), []);
  return (
    <SelfFocusing>
      <FocusGroup
        focusKey={MENU_KEY}
        boundary
        autoRestoreFocus={false}
        className="player-menu"
        role="dialog"
        aria-label={title}
        data-focus-trap
        data-testid={MENU_KEY}
      >
        <p className="player-menu-heading">{title}</p>
        {room.self_can_manage_room ? null : <p className="party-lead">{t(whoLeads(room))}</p>}
        <Scrolled onSide={onSide}>
          <PeopleList people={room.members ?? []} room={room}>
            {(member) => <PersonState state={stateOf(member)} host={member.is_host} />}
          </PeopleList>
        </Scrolled>
        <p className="party-lead">{t('watchParty.codeIs', { code: room.code })}</p>
      </FocusGroup>
    </SelfFocusing>
  );
}
