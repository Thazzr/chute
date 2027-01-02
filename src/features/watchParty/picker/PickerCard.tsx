import { memo } from 'react';
import { useT } from '../../../i18n';
import {
  Artwork,
  CardFrame,
  cardSubtitle,
  cardTitle,
  posterArt,
  protectsCardArt,
  useMediaUrl,
  useNameEpisode,
  useSpoilerSettings,
} from '../../../ui/media';
import { Face } from '../people';
import type { RoomSnapshot } from '../queries';
import { sharedProgress, type PickerEntry } from './rows';

/** As many faces as fit beside each other on a poster. */
const FACES = 3;

/**
 * A title of the picker: its poster with the faces of those in the room it has to do with, and how far
 * they are. A series the room is in the middle of says at which episode.
 */
export const PickerCard = memo(function PickerCard({
  entry,
  room,
  focusKey,
  onFocused,
  onOpen,
  onHold,
}: {
  entry: PickerEntry;
  room: RoomSnapshot;
  focusKey: string;
  onFocused: () => void;
  onOpen: (item: PickerEntry['item']) => void;
  /** As on the app's other cards: without it OK opens on key-down. */
  onHold?: (item: PickerEntry['item']) => void;
}) {
  const t = useT();
  const url = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const nameEpisode = useNameEpisode();
  const { item, members, next_up: next } = entry;
  const art = posterArt(item);
  const progress = sharedProgress(entry);
  const shown = members.length > FACES ? FACES - 1 : FACES;
  return (
    <CardFrame
      focusKey={focusKey}
      variant="poster"
      onClick={() => onOpen(item)}
      onHold={onHold && (() => onHold(item))}
      onFocused={onFocused}
      art={
        <>
          <Artwork
            src={url(art.url)}
            thumbhash={art.thumbhash}
            title={cardTitle(item)}
            protect={protectsCardArt(item, 'poster', spoilers)}
          />
          {members.length > 0 ? (
            <span
              className="party-card-faces"
              role="img"
              aria-label={members.map(({ display_name }) => display_name).join(', ')}
            >
              {members.slice(0, shown).map((person) => (
                <Face key={`${person.user_id}:${person.profile_id}`} person={person} room={room} />
              ))}
              {members.length > shown ? (
                <span className="avatar party-face">+{members.length - shown}</span>
              ) : null}
            </span>
          ) : null}
          {progress !== null ? (
            <span className="card-progress" aria-hidden="true">
              <span
                className="card-progress-fill"
                data-testid="card-progress"
                style={{ width: `${Math.round(progress * 1000) / 10}%` }}
              />
            </span>
          ) : null}
        </>
      }
      caption={
        <>
          <span className="card-title" data-testid="card-title">
            {cardTitle(item)}
          </span>
          <span className="card-sub card-sub-meta" data-testid="card-sub">
            {next
              ? t('hero.episodeIdentity', {
                  season: next.season_number,
                  episode: next.episode_number,
                })
              : cardSubtitle(item, t, nameEpisode)}
          </span>
        </>
      }
    />
  );
});
