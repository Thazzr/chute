import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  activeSegmentIndex,
  skipTarget,
  type Provenance,
  type Segment,
  type SegmentKind,
} from './segments';

/** How long "Watch intro" stays (and its fill runs). */
export const PILL_MS = 5000;

export type IntroSkipMode = 'never' | 'ask' | 'always';

/**
 * What the pill offers: skip the segment now playing, go on to the next episode from it, or go back
 * to the intro that was skipped.
 */
export type SkipPill = (
  { mode: 'skip' | 'next'; kind: SegmentKind } | { mode: 'watch'; kind: 'intro' }
) & {
  /** Where the marker of the segment this pill belongs to came from. */
  provenance: Provenance;
};

interface Args {
  /** False until the first frame has played and the profile settings are known. */
  enabled: boolean;
  segments: readonly Segment[];
  /** The reported position on the source timeline. */
  position: number;
  duration: number;
  introMode: IntroSkipMode;
  autoSkipRecap: boolean;
  autoSkipCredits: boolean;
  /** `skipped` is the segment that is left, if the seek leaves one. */
  seekTo(sourceSeconds: number, skipped?: SegmentKind): void;
  /** Starts the next episode, `byItself` or as the viewer's start; null while none is known. */
  startNext: ((byItself: boolean) => void) | null;
  /** The next episode may start with nobody asking for it. */
  startsByItself: boolean;
}

export interface SkipPillControl {
  pill: SkipPill | null;
  /**
   * Identifies the pill that shows: it changes whenever a different pill appears (the next
   * segment's, "Watch intro" after an automatic skip, the same segment again after the pill was
   * gone), so the controls know to give the new one the focus. Null while there is none.
   */
  key: string | null;
  /** OK on the pill. */
  activate(): void;
  /** Back: hides the visible pill for its segment. False when there was none. */
  dismiss(): boolean;
}

/** The provenance fields of a segment, without its timing. */
const provenanceOf = (s: Segment | undefined): Provenance => ({
  confidence: s?.confidence,
  source: s?.source,
  provider: s?.provider,
});

type Mode = 'never' | 'ask' | 'auto';

/** Offers each segment once and, per the profile's settings, skips it by itself once. */
export function useSkipPill(args: Args): SkipPillControl {
  const { enabled, segments, position } = args;
  const latest = useRef(args);
  useLayoutEffect(() => {
    latest.current = args;
  });

  const modeOf = (kind: SegmentKind): Mode => {
    if (kind === 'intro') {
      return args.introMode === 'always' ? 'auto' : args.introMode === 'ask' ? 'ask' : 'never';
    }
    if (kind === 'recap') return args.autoSkipRecap ? 'auto' : 'ask';
    if (kind === 'credits') return args.autoSkipCredits ? 'auto' : 'ask';
    return 'ask';
  };

  const index = enabled ? activeSegmentIndex(segments, position) : -1;
  const segment = index >= 0 ? segments[index] : undefined;
  const mode = segment ? modeOf(segment.kind) : 'never';

  // Segments that were skipped by themselves; a seek back into one does not skip again.
  const autoDone = useRef(new Set<number>());
  const [dismissed, setDismissed] = useState<ReadonlySet<number>>(new Set());
  const [watch, setWatch] = useState<number | null>(null);

  const skip = useCallback((s: Segment, byItself: boolean) => {
    const { duration, seekTo, startNext, startsByItself } = latest.current;
    const next = !byItself || startsByItself ? startNext : null;
    const target = skipTarget(s, duration, next !== null);
    if (target === 'next') next?.(byItself);
    else seekTo(target, s.kind);
  }, []);

  useEffect(() => {
    if (index < 0 || mode !== 'auto' || autoDone.current.has(index)) return;
    const s = latest.current.segments[index]!;
    autoDone.current.add(index);
    skip(s, true);
    if (s.kind === 'intro') setWatch(index);
  }, [index, mode, skip]);

  // "Watch intro" goes after its 5 s.
  useEffect(() => {
    if (watch === null) return;
    const timer = setTimeout(() => setWatch(null), PILL_MS);
    return () => clearTimeout(timer);
  }, [watch]);

  let pill: SkipPill | null = null;
  let key: string | null = null;
  if (watch !== null) {
    pill = { mode: 'watch', kind: 'intro', provenance: provenanceOf(segments[watch]) };
    key = `watch:${watch}`;
  } else if (segment && mode === 'ask' && !dismissed.has(index)) {
    const target = skipTarget(segment, args.duration, args.startNext !== null);
    pill = {
      mode: target === 'next' ? 'next' : 'skip',
      kind: segment.kind,
      provenance: provenanceOf(segment),
    };
    key = `skip:${index}`;
  }

  const activate = useCallback(() => {
    const { segments: list, seekTo } = latest.current;
    if (watch !== null) {
      setWatch(null);
      const intro = list[watch];
      if (intro) seekTo(intro.start);
      return;
    }
    const s = index >= 0 ? list[index] : undefined;
    if (!s || !pill) return;
    setDismissed((was) => new Set(was).add(index));
    skip(s, false);
  }, [watch, index, pill, skip]);

  const dismiss = useCallback((): boolean => {
    if (!pill) return false;
    if (watch !== null) setWatch(null);
    else setDismissed((was) => new Set(was).add(index));
    return true;
  }, [pill, watch, index]);

  return { pill, key, activate, dismiss };
}
