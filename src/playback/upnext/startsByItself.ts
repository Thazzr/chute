import { useProfileSetting } from '../../features/settings/profileSettings';
import { isStillWatchingGated } from './stillWatching';

/**
 * Whether the next title may start with nobody asking for it: with auto-play on, below the
 * still-watching limit and while the sleep timer does not hold it (`held`). Every automatic start
 * asks here.
 */
export function useStartsByItself(held: boolean): boolean {
  const autoPlay = useProfileSetting('playback.auto_play_next').value;
  return autoPlay && !held && !isStillWatchingGated();
}
