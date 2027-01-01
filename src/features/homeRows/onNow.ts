import type { components } from '../../api/generated/schema';
import type { TVHomeRow } from '../live/capabilities';

type TVHomeRowWrite = components['schemas']['TVHomeRowWrite'];
/** A row of titles, which the server calls a section. */
export type SectionRow = components['schemas']['ProfileSectionSetting'];
/** A row of the page: a section, or on Home an On Now row of Live TV. */
export type PageRow = SectionRow | TVHomeRow;

export const isOnNow = (row: PageRow): row is TVHomeRow => 'after' in row;
export const isSection = (row: PageRow): row is SectionRow => !isOnNow(row);

/** The On Now rows of a page, each after the section it stands below there. */
function placed(rows: readonly PageRow[]): TVHomeRow[] {
  let after: string | null = null;
  return rows.flatMap((row) => {
    if (isOnNow(row)) return [{ ...row, after }];
    after = row.id;
    return [];
  });
}

/**
 * What to save so that the On Now rows stand as in `rows` and are shown or hidden as it says there, or
 * null when nothing of them has changed since `before`, whose unchanged rows are the same objects. The
 * server takes all of them at once. Only a new order of the page gives them new places: otherwise a row
 * keeps the section it names, also one that is not on the page.
 */
export function onNowToSave(
  rows: readonly PageRow[],
  before: readonly PageRow[],
): TVHomeRowWrite[] | null {
  const places = placed(rows);
  const old = placed(before);
  const moved = places.some(({ id, after }, at) => id !== old[at]!.id || after !== old[at]!.after);
  const onNow = moved ? places : rows.filter(isOnNow);
  if (!moved && onNow.every((row) => before.includes(row))) return null;
  return onNow.map(({ id, own, after, hidden, title, source, collection_id, group, item_limit }) =>
    own
      ? { id, own, title, source, collection_id, group, item_limit, after, hidden }
      : { id, own, after, hidden },
  );
}
