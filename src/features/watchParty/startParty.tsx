// The way from a title into a party that is started for it: what the title's page and the menu of its
// card offer, each in its own list.
import { createContext, useContext, type ReactNode } from 'react';
import { useWatchParty } from './queries';

/** What a party can play: a film or an episode. */
export interface PartyTitle {
  contentId: string;
  type: 'movie' | 'episode';
  /** What it is called where the viewer chose it: of an episode, its series. */
  title: string;
}

const PLAYED_AS: Partial<Record<string, PartyTitle['type']>> = {
  movie: 'movie',
  series: 'episode',
  season: 'episode',
  episode: 'episode',
};

/** What a party plays of a title whose Play button plays `playId`; nothing for what it cannot play. */
export function partyTitle(
  type: string,
  playId: string | undefined,
  title: string,
): PartyTitle | undefined {
  const playedAs = PLAYED_AS[type.trim().toLowerCase()];
  return playedAs && playId ? { contentId: playId, type: playedAs, title } : undefined;
}

type StartParty = (title: PartyTitle) => void;
const StartPartyContext = createContext<StartParty | undefined>(undefined);

/** `onStart` opens the page that starts a party for a title. */
export function StartPartyProvider({
  onStart,
  children,
}: {
  onStart: StartParty;
  children: ReactNode;
}) {
  // It stands around every screen with cards, so it goes by what the shell has asked already.
  const offered = useWatchParty({ again: false }) !== undefined;
  return (
    <StartPartyContext.Provider value={offered ? onStart : undefined}>
      {children}
    </StartPartyContext.Provider>
  );
}

/** Undefined where the server offers no parties. */
export const useStartParty = () => useContext(StartPartyContext);
