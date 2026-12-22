import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { useSilo } from '../../app/SiloContext';
import { getCurrentFocusKey, setFocus } from '../../app/nav';
import { Button } from '../../app/ui';
import { useLanguage, useT, type Language } from '../../i18n';
import { formatCalendarDate, type DateFormat } from '../../i18n/dates';
import { BUFFERING_FEATURE } from '../../playback/session/bufferingQuality';
import { formatRateFloored } from './bitrate';
import { useProfileSetting } from './profileSettings';

/** The Reset button's focus key, which is also the row's key in the section. */
export const LEARNED_LIMIT_KEY = 'settings-learned-limit';
/** Where the focus goes when the row leaves while it holds it: the row above it. */
const BUFFERING_KEY = 'settings-buffering';

export interface LearnedLimit {
  kbps: number;
  observedAt: string;
}

/**
 * The limit the server learned from buffering on this TV's connection, or null when the row has
 * nothing to show: the buffering mode is off, the server lacks `buffering_quality_v1`, there is
 * no limit, or a read is pending or failed. `offered` says the setting is known and not `never`.
 */
export function useLearnedLimit(offered: boolean): LearnedLimit | null {
  const { client, baseUrl } = useSilo();
  const features = useQuery({
    queryKey: ['playback', 'capabilities', baseUrl],
    enabled: offered,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/playback/capabilities', {});
      if (!data) throw toApiError(error, response);
      return data.features;
    },
  });
  const featured = features.isSuccess && features.data.includes(BUFFERING_FEATURE);
  const connection = useQuery({
    queryKey: ['playback', 'connection', baseUrl],
    enabled: offered && featured,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/playback/connection', {});
      if (!data) throw toApiError(error, response);
      return data.learned_limit;
    },
  });
  // `featured` too: a connection read cached earlier outlives a capabilities read that now fails.
  if (!offered || !featured || !connection.isSuccess || connection.data === null) return null;
  return { kbps: connection.data.kbps, observedAt: connection.data.observed_at };
}

/**
 * Month and day in the app's language ("Oct 17", "17. Okt."), or the whole date for the ISO format;
 * text that is not a date as sent. The day is the one on this TV's calendar.
 */
function shortDate(iso: string, lang: Language, format: DateFormat): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatCalendarDate(
    { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() },
    'short',
    lang,
    format,
  );
}

/**
 * The learned limit and a button that drops it. While the delete runs the button is disabled and
 * a second press does nothing; a failure leaves the row and says so until the next try.
 */
export function LearnedLimitRow({ limit }: { limit: LearnedLimit }) {
  const t = useT();
  const lang = useLanguage();
  const dateFormat = useProfileSetting('ui.date_format').value;
  const { client, baseUrl, device } = useSilo();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Set at once, where `busy` only shows after the next render: two presses in a row are one call.
  const running = useRef(false);

  // The row leaves after a reset (or when a read says the limit is gone). If it held the focus,
  // the focus goes to the buffering row above it instead of nowhere. The queued `setFocus`, not
  // `moveFocusTo`: the navigation service removes the row's element in a queue of its own.
  useEffect(
    () => () => {
      if (getCurrentFocusKey() === LEARNED_LIMIT_KEY) void setFocus(BUFFERING_KEY);
    },
    [],
  );

  const reset = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const { error, response } = await client.DELETE('/api/v2/playback/connection/learned-limit', {
        // Only the generated type asks for it; the device middleware sets the same value.
        params: { header: { 'X-Silo-Device-Id': device.id } },
      });
      if (!response.ok) throw toApiError(error, response);
      // Settles once the connection has been read again, so the row is gone (or says what stays).
      await queryClient.invalidateQueries({ queryKey: ['playback', 'connection', baseUrl] });
    } catch {
      setFailed(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <p className="settings-name" data-testid="settings-learned-limit-title">
        {t('settings.learnedLimit.title', {
          rate: formatRateFloored(limit.kbps, lang, t),
          date: shortDate(limit.observedAt, lang, dateFormat),
        })}
      </p>
      {failed ? (
        <p className="settings-error" role="alert">
          {t('settings.learnedLimit.failed')}
        </p>
      ) : null}
      <p className="settings-scope">{t('settings.learnedLimit.hint')}</p>
      <div className="settings-choices">
        <Button
          focusKey={LEARNED_LIMIT_KEY}
          className="choice settings-pill"
          data-testid={LEARNED_LIMIT_KEY}
          aria-disabled={busy}
          onClick={() => void reset()}
        >
          {t('settings.learnedLimit.reset')}
        </Button>
      </div>
    </>
  );
}
