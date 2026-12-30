import { useState } from 'react';
import { Star } from 'lucide-react';
import { Focusable, FocusGroup, moveFocusTo, type ArrowHandler } from '../../../app/nav';
import { useT } from '../../../i18n';
import {
  Artwork,
  keepAtOrigin,
  mountedIndices,
  useMediaUrl,
  useSpoilerSettings,
} from '../../../ui/media';
import { slotAt, titleOf, type Line, type Clock, type Slot } from './listings';
import { HALF_HOUR, type Channel } from './queries';

// The TV viewport is fixed for the lifetime of the app.
export const ROWS =
  typeof window !== 'undefined' && window.matchMedia?.('(max-height: 1060px)').matches ? 3 : 6;
const ROW_HEIGHT = 96;
export const FAVORITE = -2;
const CHANNEL = -1;

export function guideKey(line: Line, column: number) {
  return 'live:' + line.id + ':' + column;
}

function Picture({ slot }: { slot: Slot }) {
  const media = useMediaUrl();
  const spoilers = useSpoilerSettings();
  const { summary, program } = slot;
  const src = media(summary?.backdrop_url ?? program?.image_url ?? summary?.poster_url);
  if (!src) return null;
  return (
    <span className="live-guide-art">
      <Artwork
        src={src}
        title={program?.title ?? ''}
        thumbhash={summary?.backdrop_thumbhash}
        protect={
          summary?.type === 'episode' &&
          summary.backdrop_is_episode_still !== false &&
          spoilers.images
        }
      />
    </span>
  );
}

function Station({ channel }: { channel: Channel }) {
  const media = useMediaUrl();
  const [failed, setFailed] = useState<string>();
  const url = media(channel.logo_url);
  return (
    <>
      <span className="live-guide-logo" data-tone={channel.logo_tone}>
        {url && url !== failed ? (
          <img src={url} onError={() => setFailed(url)} alt="" />
        ) : (
          (channel.callsign || channel.name).slice(0, 2).toUpperCase()
        )}
      </span>
      <span className="live-guide-label">
        <strong>{channel.name}</strong>
        <small>
          {channel.number} {channel.callsign}
        </small>
      </span>
    </>
  );
}

export function Highlights({ line, slot, clock }: { line: Line; slot: Slot; clock: Clock }) {
  const t = useT();
  const spoilers = useSpoilerSettings();
  const { channel } = line;
  const { program, summary } = slot;
  const subtitle = program?.subtitle || (summary?.type === 'episode' ? summary.title : '');
  const details = [
    clock.range(slot),
    subtitle,
    summary?.year ?? program?.year,
    program?.rating ?? summary?.content_rating,
    ...(summary?.genres ?? program?.categories ?? []),
    program?.is_new ? t('live.guide.new') : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
  const matched = channel.matched;
  const overview =
    summary?.type === 'episode' && spoilers.overviews
      ? undefined
      : (summary?.overview ?? program?.description);
  return (
    <div className="live-guide-hero">
      <Picture slot={slot} />
      <div className="live-guide-label">
        <strong>{titleOf(slot, t)}</strong>
        <span>{[channel.name, details].filter(Boolean).join(' · ')}</span>
        <small>
          {channel.unplayable
            ? t('live.guide.unsupported')
            : matched?.program_title && matched.program_start_at
              ? clock.time(Date.parse(matched.program_start_at)) + ' · ' + matched.program_title
              : overview}
        </small>
      </div>
    </div>
  );
}

function TimeScale({ clock, start, end }: { clock: Clock; start: number; end: number }) {
  const ticks = [];
  for (let at = start; at < end; at += HALF_HOUR) {
    ticks.push(
      <span key={at} style={{ left: ((at - start) / (end - start)) * 100 + '%' }}>
        {clock.time(at)}
      </span>,
    );
  }
  return <div className="live-guide-time">{ticks}</div>;
}

function OnNow({ line, clock, now }: { line: Line; clock: Clock; now: number }) {
  const t = useT();
  const slot = line.slots[0]!;
  const next = line.next;
  const progress =
    slot.program && slot.program.listing !== 'none'
      ? Math.max(0, Math.min(1, (now - slot.start) / (slot.end - slot.start)))
      : 0;
  return (
    <>
      <Picture slot={slot} />
      <span className="live-guide-label">
        <strong>{titleOf(slot, t)}</strong>
        <small>
          {clock.range(slot)} {slot.program?.subtitle}
        </small>
      </span>
      {next ? (
        <span className="live-guide-label">
          <small>
            {t('live.guide.next')} · {clock.time(Date.parse(next.program.start_at))}
          </small>
          <span>{next.summary?.series_title || next.summary?.title || next.program.title}</span>
        </span>
      ) : null}
      {progress > 0 ? (
        <span className="live-guide-progress" style={{ width: progress * 100 + '%' }} />
      ) : null}
    </>
  );
}

export function GuideRows({
  rows,
  top,
  active,
  start,
  end,
  now,
  clock,
  onFocus,
  onFavorite,
  onSlot,
  onMore,
  onAdvance,
  onRetreat,
}: {
  rows: Line[];
  top: number;
  active: number;
  start?: number;
  end: number;
  now: number;
  clock: Clock;
  onFocus: (row: number, column: number) => void;
  onFavorite: (channel: Channel) => void;
  onSlot: (line: Line, slot: Slot) => void;
  onMore: () => void;
  onAdvance: (line: Line) => void;
  onRetreat?: (line: Line) => void;
}) {
  const t = useT();
  const full = start !== undefined;
  const arrow =
    (line: Line, index: number): ArrowHandler =>
    (direction, key) => {
      const col = Number(key.slice(key.lastIndexOf(':') + 1));
      if (direction === 'left' || direction === 'right') {
        if (direction === 'right' && col === line.slots.length - 1) {
          if (full) onAdvance(line);
          return true;
        }
        if (direction === 'left' && col === 0 && full && onRetreat) {
          onRetreat(line);
          return true;
        }
        return moveFocusTo(guideKey(line, col + (direction === 'left' ? -1 : 1)));
      }
      const next = rows[index + (direction === 'up' ? -1 : 1)];
      if (!next) {
        if (direction === 'up') return moveFocusTo(full ? 'live-full' : 'live-now');
        onMore();
        return true;
      }
      const slot = line.slots[col];
      const at = slot && now >= slot.start && now < slot.end ? now : slot?.start;
      return moveFocusTo(guideKey(next, at === undefined ? col : slotAt(next, at)));
    };
  return (
    <>
      <div className="live-guide-scale">
        <span>{clock.date(start ?? now)}</span>
        {full ? (
          <TimeScale start={start} end={end} clock={clock} />
        ) : (
          <span>
            {t('live.guide.now')} · {clock.time(now)}
          </span>
        )}
      </div>
      <div className="live-guide-grid" onScroll={keepAtOrigin} data-transform-scrolled="box">
        {mountedIndices(top, active, ROWS, rows.length, 1, 1).map((index) => {
          const line = rows[index]!;
          const { channel } = line;
          const button = (column: number) => ({
            focusKey: guideKey(line, column),
            onFocused: () => onFocus(index, column),
          });
          return (
            <FocusGroup
              key={line.id}
              focusKey={'live-row:' + line.id}
              enterable
              className="live-guide-row"
              style={{ top: (index - top) * ROW_HEIGHT }}
              onArrow={arrow(line, index)}
              preferredChildFocusKey={guideKey(line, slotAt(line, now))}
            >
              <div className="live-guide-station">
                <Focusable
                  {...button(FAVORITE)}
                  aria-label={t(channel.favorite ? 'live.guide.remove' : 'live.guide.add', {
                    channel: channel.name,
                  })}
                  className="live-guide-star"
                  onClick={() => onFavorite(channel)}
                  aria-pressed={channel.favorite}
                >
                  <Star
                    size={30}
                    fill={channel.favorite ? 'currentColor' : 'none'}
                    aria-hidden="true"
                  />
                </Focusable>
                <Focusable
                  {...button(CHANNEL)}
                  onClick={() => {
                    const current = line.slots[slotAt(line, now)];
                    if (current) onSlot(line, current);
                  }}
                  aria-label={t('live.guide.details', { channel: channel.name })}
                >
                  <Station channel={channel} />
                </Focusable>
              </div>
              <div className="live-guide-cells">
                {line.slots.map((slot, col) => (
                  <Focusable
                    key={col}
                    {...button(col)}
                    className={full ? 'live-guide-cell' : 'live-guide-on-now'}
                    data-current={slot.start <= now && now < slot.end}
                    data-missing={!slot.program && !slot.block}
                    style={
                      full
                        ? { flexGrow: ((slot.end - slot.start) / (end - start)) * 100 }
                        : undefined
                    }
                    onClick={() => onSlot(line, slot)}
                  >
                    {full ? (
                      <span className="live-guide-label">
                        <strong>{titleOf(slot, t)}</strong>
                        <small>
                          {channel.unplayable ? t('live.guide.unsupported') : clock.range(slot)}{' '}
                          {slot.program?.subtitle}
                        </small>
                      </span>
                    ) : (
                      <OnNow line={line} clock={clock} now={now} />
                    )}
                  </Focusable>
                ))}
              </div>
            </FocusGroup>
          );
        })}
        {full && now >= start && now < end ? (
          <div
            className="live-guide-marker"
            style={{ height: Math.min(ROWS, rows.length) * ROW_HEIGHT }}
          >
            <span style={{ left: ((now - start) / (end - start)) * 100 + '%' }} />
          </div>
        ) : null}
      </div>
    </>
  );
}

export function GuideSkeleton({ full }: { full: boolean }) {
  const t = useT();
  return (
    <div role="status" aria-label={t('live.guide.loading')} className="live-guide-skeleton">
      {Array.from({ length: ROWS }, (_, i) => (
        <div key={i}>
          <span className="skeleton" />
          <span className="skeleton" />
          {full ? <span className="skeleton" /> : null}
        </div>
      ))}
    </div>
  );
}
