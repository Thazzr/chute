import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSilo } from '../../app/SiloContext';
import { Button } from '../../app/ui';
import { useLanguage, useT, type MessageKey } from '../../i18n';
import { getPlatform } from '../../platform';
import { formatRateFloored } from './bitrate';
import { usePlaybackConnection } from './learnedLimit';
import { useProfileSetting } from './profileSettings';
import { ScopeLine } from './settingsRows';
import { measureDownload, saveSpeedResult } from './speedRun';

/** The test button's focus key, which is also the row's key in the section. */
export const SPEED_TEST_KEY = 'settings-speed-test';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

type Translate = ReturnType<typeof useT>;

/** How long ago, floored to the unit; a time that is not yet here (or not a time) reads "just now". */
function agoText(t: Translate, ms: number): string {
  // Written so that a negative or NaN difference lands here too.
  if (!(ms >= MINUTE_MS)) return t('settings.speed.ago.now');
  const counted = (n: number, key: 'minutes' | 'hours' | 'days') =>
    n === 1 ? t(`settings.speed.ago.${key}.one`) : t(`settings.speed.ago.${key}`, { n });
  if (ms < HOUR_MS) return counted(Math.floor(ms / MINUTE_MS), 'minutes');
  if (ms < DAY_MS) return counted(Math.floor(ms / HOUR_MS), 'hours');
  return counted(Math.floor(ms / DAY_MS), 'days');
}

const TRANSPORT_TEXT: Record<string, MessageKey> = {
  wifi: 'settings.speed.transport.wifi',
  ethernet: 'settings.speed.transport.ethernet',
  cellular: 'settings.speed.transport.cellular',
};

/** What a finished test left to say under the button. */
type Status = { kind: 'failed' } | { kind: 'notSaved' } | { kind: 'retry'; seconds: number };

/**
 * The connection speed the server knows for this TV, a line on what Auto may play, and a button
 * that measures the link: a download from the server, timed, then stored for this device. One test
 * runs at a time. Leaving the row abandons a running test without saving or saying anything.
 */
export function SpeedTestRow() {
  const t = useT();
  const lang = useLanguage();
  const { client, baseUrl } = useSilo();
  const queryClient = useQueryClient();
  const connection = usePlaybackConnection();
  const bufferingMode = useProfileSetting('playback.buffering_quality_mode').value;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  // Set at once, where `busy` only shows after the next render: two presses in a row are one test.
  const running = useRef(false);
  // The running test's own controller: leaving the row aborts it.
  const abandon = useRef<AbortController | null>(null);
  // The TV's clock for the "ago" in the reading, read again every minute.
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(id);
  }, []);
  useEffect(() => () => abandon.current?.abort(), []);
  // A "try again in n seconds" line goes when the time is up.
  useEffect(() => {
    if (status?.kind !== 'retry') return;
    const id = setTimeout(() => setStatus(null), status.seconds * 1000);
    return () => clearTimeout(id);
  }, [status]);

  const rate = (kbps: number) => formatRateFloored(kbps, lang, t);
  const ago = (iso: string) => agoText(t, now - Date.parse(iso));
  let reading = t('settings.speed.notMeasured');
  if (connection?.probe) {
    const probe = connection.probe;
    reading = t('settings.speed.probe', {
      rate: probe.lower_bound
        ? t('settings.speed.fasterThan', { rate: rate(probe.kbps) })
        : rate(probe.kbps),
      ago: ago(probe.measured_at),
      transport: t(TRANSPORT_TEXT[probe.transport] ?? 'settings.speed.transport.other'),
    });
  } else if (connection?.playback_sample) {
    const sample = connection.playback_sample;
    reading = t('settings.speed.sample', {
      rate: t('settings.speed.fasterThan', { rate: rate(sample.kbps) }),
      ago: ago(sample.measured_at),
    });
  }
  // The server's number includes the learned limit, which the mode "never" ignores.
  const budget = connection?.auto_budget_kbps;
  const showBudget =
    budget !== undefined && !(bufferingMode === 'never' && connection?.learned_limit);

  /** What the test leaves to say; null when it is saved (or abandoned). */
  const run = async (signal: AbortSignal): Promise<Status | null> => {
    const outcome = await measureDownload(client, signal);
    if (outcome.kind === 'abandoned') return null;
    if (outcome.kind === 'failed') return { kind: 'failed' };
    if (outcome.kind === 'limited') return { kind: 'retry', seconds: outcome.retryAfterSeconds };
    // Asked once the test is over, so the result names the connection it ran over.
    const transport = await getPlatform().readNetworkTransport();
    if (signal.aborted) return null;
    const saved = await saveSpeedResult(client, {
      result: outcome.result,
      transport,
      receipt: outcome.receipt,
    });
    if (!saved) return { kind: 'notSaved' };
    // Settles once the server's reading is here, so the row shows it (and the learned limit follows).
    await queryClient.invalidateQueries({ queryKey: ['playback', 'connection', baseUrl] });
    return null;
  };

  const start = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setStatus(null);
    const control = new AbortController();
    abandon.current = control;
    const { signal } = control;
    try {
      setStatus(await run(signal));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <p className="settings-name">{t('settings.speed.title')}</p>
      <p className="settings-hint" data-testid="settings-speed-reading">
        {reading}
      </p>
      {showBudget ? (
        <p className="settings-hint" data-testid="settings-speed-auto">
          {t('settings.speed.auto', { rate: rate(budget) })}
        </p>
      ) : null}
      <ScopeLine scope="device" />
      <div className="settings-choices">
        <Button
          focusKey={SPEED_TEST_KEY}
          className="choice settings-pill"
          data-testid={SPEED_TEST_KEY}
          aria-disabled={busy}
          onClick={() => void start()}
        >
          {t(busy ? 'settings.speed.testing' : 'settings.speed.test')}
        </Button>
      </div>
      {status === null ? null : (
        <p
          className={status.kind === 'retry' ? 'settings-hint' : 'settings-error'}
          role="status"
          data-testid="settings-speed-status"
        >
          {status.kind === 'retry'
            ? t(status.seconds === 1 ? 'settings.speed.retryIn.one' : 'settings.speed.retryIn', {
                n: status.seconds,
              })
            : t(status.kind === 'failed' ? 'settings.speed.failed' : 'settings.speed.notSaved')}
        </p>
      )}
    </>
  );
}
