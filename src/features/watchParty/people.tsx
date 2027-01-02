import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { useTextScale } from '../../ui/textScale';
import { initials } from '../detail/info';
import type { RoomSnapshot } from './queries';

export type Member = NonNullable<RoomSnapshot['members']>[number];
type Person = Pick<Member, 'user_id' | 'profile_id' | 'display_name'>;

/**
 * How many of the people a panel shows, as the heights in src/styles/watch-party.css have it: between
 * the safe areas the strip and the panel's own edges take 171 px, its heading 49 and the line under that
 * 34, and a person 60 with 24 above. Where not all have room, the line that counts the others takes
 * the place of one.
 */
function peopleShown(count: number, textScale: number, led: boolean): number {
  const height = window.innerHeight * 0.9 - 171 - (led ? 83 : 49) * textScale;
  const room = Math.floor(height / (24 + 60 * textScale));
  return count <= room ? count : room - 1;
}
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

interface PeopleProps {
  people: readonly Member[];
  room: RoomSnapshot;
  children: (member: Member) => ReactNode;
}

/** People of the room, one under the other, each with what there is to say of them. */
export function PeopleList({ people, room, children }: PeopleProps) {
  const t = useT();
  return (
    <ul className="party-people-list">
      {people.map((member) => (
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
  );
}

export type PersonDoes = 'buffering' | 'syncing' | 'ready' | 'connected';

/** What somebody is doing, and who hosts. */
export function PersonState({ state, host }: { state: PersonDoes; host: boolean }) {
  const t = useT();
  return (
    <>
      {state === 'ready' ? <Check size={22} aria-hidden="true" /> : null}
      {t(`watchParty.person.${state}`)}
      {host ? <span className="party-host">{t('watchParty.host')}</span> : null}
    </>
  );
}

/** As many of them as have room, under a title. */
export function PeoplePanel({
  title,
  lead,
  people,
  testId,
  ...rest
}: PeopleProps & {
  title: string;
  /** A line under the title. */
  lead?: string;
  testId: string;
}) {
  const t = useT();
  const shown = peopleShown(people.length, useTextScale(), lead !== undefined);
  const more = people.length - shown;
  return (
    <section className="party-people" data-testid={testId}>
      <h2>{title}</h2>
      {lead === undefined ? null : <p className="party-lead">{lead}</p>}
      <PeopleList people={people.slice(0, shown)} {...rest} />
      {more > 0 ? (
        <p className="party-lead">{t('watchParty.morePeople', { count: more })}</p>
      ) : null}
    </section>
  );
}
