import type { components } from '../../../api/generated/schema';
import type { Language, useT } from '../../../i18n';
import type { TimeFormat } from '../../../i18n/clock';
import { HALF_HOUR, type Channel, type Page, type Program } from './queries';

type TV = components['schemas'];

export interface Slot {
  program?: Program;
  block?: TV['TVGuideBlock'];
  summary?: TV['TVProgramSummary'];
  /** Clipped to the requested window. A program may have started earlier. */
  start: number;
  end: number;
}

export interface Line {
  id: string;
  channel: Channel;
  slots: Slot[];
  next?: TV['TVOnNowProgram'];
}

export function lines(page: Page): Line[] {
  if ('start' in page) {
    return page.items.map(({ channel, cells }) => ({
      id: channel.id,
      channel,
      slots: cells.map((cell) => {
        const program = cell.status === 'program' ? cell.program : undefined;
        return {
          start: Date.parse(cell.start_at),
          end: Date.parse(cell.end_at),
          program,
          block: cell.status === 'block' ? cell.block : undefined,
          summary: program?.media_item_id ? page.summaries?.[program.media_item_id] : undefined,
        };
      }),
    }));
  }
  return page.items.map(({ channel, now, next }) => ({
    id: channel.id,
    channel,
    next,
    slots: [
      {
        ...now,
        start: now ? Date.parse(now.program.start_at) : 0,
        end: now ? Date.parse(now.program.end_at) : 0,
      },
    ],
  }));
}

/** All rows cover the same window. A later page can cut it short. */
export function listings(pages: Page[]) {
  const end = pages.reduce(
    (earliest, page) => ('end' in page ? Math.min(earliest, Date.parse(page.end)) : earliest),
    Infinity,
  );
  const rows = pages.flatMap(lines);
  if (Number.isFinite(end)) {
    for (const row of rows) {
      row.slots = row.slots.filter((slot) => slot.start < end);
      const last = row.slots[row.slots.length - 1];
      if (last) last.end = end;
    }
  }
  return { rows, end };
}

export function slotAt(line: Line, instant: number) {
  const at = line.slots.findIndex((slot) => instant >= slot.start && instant < slot.end);
  return at < 0 ? 0 : at;
}

export function titleOf(slot: Slot, t: ReturnType<typeof useT>) {
  if (slot.block) return t('live.guide.block', { count: slot.block.program_count });
  if (!slot.program) return t('live.guide.unavailable');
  if (slot.program.listing === 'none') return t('live.guide.noListings');
  return slot.summary?.series_title || slot.summary?.title || slot.program.title;
}

export function halfHour(instant: number) {
  return Math.floor(instant / HALF_HOUR) * HALF_HOUR;
}

/** Use the profile's zone, including daylight saving changes. A TV with an older time-zone
 * database can use the offsets supplied on the page instead. */
export function guideClock(page: Page, lang: Language, preference: TimeFormat = 'auto') {
  const locale = lang === 'en' ? 'en-US' : 'de-DE';
  function format(options: Intl.DateTimeFormatOptions) {
    try {
      const formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: page.timezone });
      return (at: number) => formatter.format(at);
    } catch {
      const utc = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
      return (at: number) => {
        const offset = page.utc_offsets.reduce(
          (previous, entry) => (Date.parse(entry.from) <= at ? entry.utc_offset_seconds : previous),
          0,
        );
        return utc.format(at + offset * 1000);
      };
    }
  }
  const twelve = preference === '12h' || (preference === 'auto' && lang === 'en');
  const time = format({
    hour: twelve ? 'numeric' : '2-digit',
    minute: '2-digit',
    hourCycle: twelve ? 'h12' : 'h23',
  });
  const date = format({ weekday: 'short', month: 'short', day: 'numeric' });
  function range(slot: Slot) {
    const span = slot.program ?? slot.block;
    return span ? time(Date.parse(span.start_at)) + ' – ' + time(Date.parse(span.end_at)) : '';
  }
  return { time, date, range };
}

export type Clock = ReturnType<typeof guideClock>;
