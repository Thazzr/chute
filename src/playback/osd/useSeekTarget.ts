import { useCallback, useEffect, useState } from 'react';
import type { SegmentKind } from '../skip/segments';
import type { PlaybackSession } from '../usePlaybackSession';

/** How often a seek that waits for the room is looked at again. */
const LOOK_MS = 200;

/**
 * The viewer's seek. In a room it is a wish at first: `target` says where it wants to go until the
 * room goes there or lets it go; outside of one it is always null.
 */
export function useSeekTarget({
  seekTo,
  seekTarget,
}: Pick<PlaybackSession, 'seekTo' | 'seekTarget'>) {
  const [target, setTarget] = useState(seekTarget);
  const seek = useCallback(
    (sourceSeconds: number, skipped?: SegmentKind) => {
      void seekTo(sourceSeconds, skipped);
      setTarget(seekTarget());
    },
    [seekTo, seekTarget],
  );
  const held = target !== null;
  useEffect(() => {
    if (!held) return undefined;
    const timer = setInterval(() => setTarget(seekTarget()), LOOK_MS);
    return () => clearInterval(timer);
  }, [held, seekTarget]);
  return { target, seek };
}
