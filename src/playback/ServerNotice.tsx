// A message from the server over the playback control channel (an administrator's note, a restart
// or shutdown notice): a card at the top of the picture for a few seconds. It never pauses the
// video, takes no focus and no key.
import { useEffect, useState } from 'react';
import { useT, type MessageKey } from '../i18n';
import type { ServerNotice } from './control/commands';

/** How long a notice stays; the time does not run while the page is hidden. */
export const SERVER_NOTICE_MS = 8_000;

const TEXTS: Record<ServerNotice['kind'], { title: MessageKey; message: MessageKey }> = {
  message: { title: 'player.server.message.title', message: 'player.server.message.fallback' },
  restarting: {
    title: 'player.server.restarting.title',
    message: 'player.server.restarting.text',
  },
  shuttingDown: {
    title: 'player.server.shuttingDown.title',
    message: 'player.server.shuttingDown.text',
  },
};

/**
 * Whether the latest notice is still on its time. It lives above the player's views (which
 * come and go with every reload of the stream), so a reload does not bring a notice back.
 */
export function useServerNoticeShown(notice: ServerNotice | null): boolean {
  const [goneId, setGoneId] = useState(0);
  const id = notice?.id ?? 0;
  useEffect(() => {
    if (id === 0) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A new notice, and the page coming back after it was hidden, start the full time.
    const arm = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(() => setGoneId(id), SERVER_NOTICE_MS);
    };
    arm();
    document.addEventListener('visibilitychange', arm);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', arm);
    };
  }, [id]);
  return id !== goneId;
}

export function ServerNoticeCard({
  notice,
  shown,
}: {
  notice: ServerNotice | null;
  shown: boolean;
}) {
  const t = useT();
  if (!notice) return null;
  const texts = TEXTS[notice.kind];
  return (
    <div
      className="server-notice"
      role="status"
      data-testid="server-notice"
      data-tone={notice.tone}
      data-visible={shown}
    >
      <p className="server-notice-title">{notice.title ?? t(texts.title)}</p>
      <p className="server-notice-message">{notice.message ?? t(texts.message)}</p>
    </div>
  );
}
