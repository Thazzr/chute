// The parties a profile was in last on this TV, to join again from the start page. Of a room nothing
// but its code is kept: its token stays in the room's entry, and is gone with it.
import { useEffect } from 'react';
import { serverRecordKey } from '../../app/servers';
import { getPlatform, readProfileEntry, writeProfileEntry } from '../../platform';
import { useItemDetail } from '../detail/queries';
import { useReader, type RoomSnapshot } from './queries';
import type { RoomEnd } from './room/roomConnection';

export interface RecentParty {
  code: string;
  /** What it played or had up next last: a film, or the series of an episode. */
  title?: string;
  /** Epoch milliseconds of when it was entered, or when its title changed last. */
  at: number;
}

/** As many as the start page has room for. */
const KEPT = 3;
/** The server ends a room nothing has happened in for a day. */
const MAX_AGE_MS = 24 * 3_600_000;

const nameOf = (profileId: string) => `parties:${profileId}`;

function isParty(value: unknown): value is RecentParty {
  const party = value as Partial<RecentParty> | null;
  return (
    typeof party?.code === 'string' &&
    typeof party.at === 'number' &&
    ['string', 'undefined'].includes(typeof party.title)
  );
}

/** The newest first. */
export function recentParties(baseUrl: string, profileId: string): RecentParty[] {
  const key = serverRecordKey(baseUrl);
  const entry = readProfileEntry(getPlatform().storage, key, nameOf(profileId));
  return Array.isArray(entry)
    ? entry.filter(isParty).filter(({ at }) => Date.now() - at < MAX_AGE_MS)
    : [];
}

/** Keeps a party in front of the others, or without `party` takes the one with this code out. */
function write(baseUrl: string, profileId: string, code: string, party?: RecentParty) {
  const others = recentParties(baseUrl, profileId).filter((one) => one.code !== code);
  const parties = party ? [party, ...others].slice(0, KEPT) : others;
  const key = serverRecordKey(baseUrl);
  writeProfileEntry(getPlatform().storage, key, nameOf(profileId), parties);
}

/** For a party that is over. */
export const forgetParty = (baseUrl: string, profileId: string, code: string) =>
  write(baseUrl, profileId, code);

/** Remembers the room the app is in, with its title, until the app learns that it is over. */
export function useRememberedParty(room: RoomSnapshot | undefined, over: RoomEnd | undefined) {
  const { baseUrl, profileId } = useReader();
  const contentId = room?.selected_content_id;
  const { data: detail } = useItemDetail(contentId ?? '', contentId !== undefined);
  const code = room?.code;
  const title = detail && (detail.series_title ?? detail.title);
  const ended = over === 'closed' || over === 'refused';
  useEffect(() => {
    if (!code) return;
    if (ended) return forgetParty(baseUrl, profileId, code);
    const known = recentParties(baseUrl, profileId).find((one) => one.code === code);
    write(baseUrl, profileId, code, { code, title: title ?? known?.title, at: Date.now() });
  }, [baseUrl, profileId, code, title, ended]);
}
