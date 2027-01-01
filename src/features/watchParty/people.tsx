import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { initials } from '../detail/info';
import type { RoomSnapshot } from './queries';

type Member = NonNullable<RoomSnapshot['members']>[number];
type Person = Pick<Member, 'user_id' | 'profile_id' | 'display_name'>;

/** As many people as a panel has room for at the largest text size. */
const SHOWN_PEOPLE = 6;
/** One colour per person, by the place in the room, as on the web. */
const TINTS = 4;

/** The initials of someone in the room, in the same colour wherever they stand. */
export function Face({ person, room }: { person: Person; room: RoomSnapshot }) {
  const place = (room.members ?? []).findIndex(
    (one) => one.user_id === person.user_id && one.profile_id === person.profile_id,
  );
  return (
    <span className="avatar party-face" data-tint={Math.max(0, place) % TINTS} aria-hidden="true">
      {initials(person.display_name)}
    </span>
  );
}

/** People of the room, one under the other, each with what there is to say of them. */
export function PeoplePanel({
  title,
  people,
  room,
  testId,
  children,
}: {
  title: string;
  people: readonly Member[];
  room: RoomSnapshot;
  testId: string;
  children: (member: Member) => ReactNode;
}) {
  const t = useT();
  const more = people.length - SHOWN_PEOPLE;
  return (
    <section className="party-people" data-testid={testId}>
      <h2>{title}</h2>
      <ul>
        {people.slice(0, SHOWN_PEOPLE).map((member) => (
          <li key={`${member.user_id}:${member.profile_id}`}>
            <Face person={member} room={room} />
            <span className="party-person">
              <span className="party-person-name">
                {member.is_self
                  ? t('watchParty.you', { name: member.display_name })
                  : member.display_name}
              </span>
              <span className="party-person-state">{children(member)}</span>
            </span>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <p className="party-lead">{t('watchParty.morePeople', { count: more })}</p>
      ) : null}
    </section>
  );
}
