import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Runs `action` when `when` turns true, once. The action is the one of the latest render, and a
 * new one (the host renders again and hands over a fresh callback) does not run it a second time.
 */
export function useOnceWhen(when: boolean, action: () => void): void {
  const latest = useRef(action);
  useLayoutEffect(() => {
    latest.current = action;
  });
  useEffect(() => {
    if (when) latest.current();
  }, [when]);
}
