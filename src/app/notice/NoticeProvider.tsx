import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { NoticeHost, type Notice } from './NoticeHost';

/** How long a short notice (a title was marked, a change failed) stays on screen. */
export const NOTICE_MS = 4000;

interface NoticeApi {
  notify: (text: string) => void;
  /** On: takes the shown notice away and drops new ones, until it is off again. */
  setQuiet: (quiet: boolean) => void;
}

const NoticeContext = createContext<NoticeApi | null>(null);

/**
 * The app's one place for short notices. It sits around the screen stack, not in a screen, so a
 * notice outlives the screen that raised it. The context carries only functions: a notice that
 * comes or goes renders nothing but its own line.
 */
export function NoticeProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const quiet = useRef(false);
  const api = useMemo<NoticeApi>(
    () => ({
      notify: (text) => {
        if (!quiet.current) setNotice({ text });
      },
      setQuiet: (next) => {
        quiet.current = next;
        if (next) setNotice(null);
      },
    }),
    [],
  );
  return (
    <NoticeContext.Provider value={api}>
      {children}
      <NoticeHost notice={notice} />
    </NoticeContext.Provider>
  );
}

function useNoticeApi(): NoticeApi {
  const api = useContext(NoticeContext);
  if (!api) throw new Error('A notice needs a NoticeProvider');
  return api;
}

/** Shows a short notice in place of the one on screen; the function never changes. */
export function useNotify(): (text: string) => void {
  return useNoticeApi().notify;
}

/**
 * No notices while this is mounted: for a screen that has its own. The one on screen goes in a
 * layout effect, before the new screen is painted, so it is never seen over it.
 */
export function QuietNotices() {
  const { setQuiet } = useNoticeApi();
  useLayoutEffect(() => {
    setQuiet(true);
    return () => setQuiet(false);
  }, [setQuiet]);
  return null;
}
