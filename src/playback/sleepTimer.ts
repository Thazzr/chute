import { useCallback, useEffect, useState } from 'react';

/** What the gear's menu offers between Off and the end of the title, in minutes. */
export const SLEEP_MINUTES = [15, 30, 45, 60, 90] as const;

/** A moment of the clock with the minutes it was set to, or the end of the title that plays. */
export type SleepTimer = { minutes: number; until: number } | 'end';

export interface SleepTimerControl {
  /** Undefined while it is off. */
  timer: SleepTimer | undefined;
  /** What is left of a timer in minutes, a begun one counted whole. */
  minutesLeft: number | undefined;
  /** Its time is up, and the player has not paused for it yet. */
  due: boolean;
  /** Nothing may start by itself: the time is up, or it ends with this title. */
  holds: boolean;
  /** Sets it to so many minutes from now or to the end of the title; undefined turns it off. */
  choose(choice: number | 'end' | undefined): void;
}

const read = (timer: SleepTimer | undefined) => ({
  timer,
  minutesLeft:
    typeof timer === 'object'
      ? Math.max(0, Math.ceil((timer.until - Date.now()) / 60_000))
      : undefined,
});

/** The sleep timer of a title; `carried` is what the title before it in this player left running. */
export function useSleepTimer(carried: SleepTimer | undefined): SleepTimerControl {
  const [{ timer, minutesLeft }, setState] = useState(() => read(carried));

  // The clock is read again each second, so a TV that slept or stalled in between is not late.
  useEffect(() => {
    if (typeof timer !== 'object') return undefined;
    const tick = setInterval(
      () =>
        setState((was) => {
          const now = read(was.timer);
          return now.minutesLeft === was.minutesLeft ? was : now;
        }),
      1000,
    );
    return () => clearInterval(tick);
  }, [timer]);

  const choose = useCallback(
    (choice: number | 'end' | undefined) =>
      setState(
        read(
          typeof choice === 'number'
            ? { minutes: choice, until: Date.now() + choice * 60_000 }
            : choice,
        ),
      ),
    [],
  );

  const due = minutesLeft === 0;
  return { timer, minutesLeft, due, holds: due || timer === 'end', choose };
}
