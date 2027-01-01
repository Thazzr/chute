import type { components } from '../../api/generated/schema';
import { uuidV4 } from '../../playback/uuid';

type SectionOverride = components['schemas']['SectionOverride'];
export type SectionOverrideWrite = components['schemas']['SectionOverrideWrite'];

/**
 * The saved overrides by the id of their row. A row of the profile's own is its override and names no
 * section. Of several overrides of one section the last counts.
 */
export const overridesByRow = (saved: readonly SectionOverrideWrite[]) =>
  new Map(saved.map((override) => [override.section_id || override.id, override]));

/**
 * What to save so that the page's rows stand in the order of `rows`, each shown or hidden and the
 * banner or not as it says there. `before` is the rows as they were read, `saved` the profile's saved
 * overrides. Every row is listed, which tells the server to keep the overrides of the rows that are not
 * on the page. The owner's rows the profile never changed are not sent, and have no position until the
 * profile orders the page, so that a later change of the owner still arrives.
 *
 * `featured` is sent for a row the viewer made the banner or took it from, and for one with a saved
 * choice.
 *
 * A row of the profile's own that `saved` does not hold is neither listed nor sent: listed without
 * its override, the server would delete it.
 */
export function overridesToSave(
  rows: readonly { id: string; hidden: boolean; featured: boolean; is_custom: boolean }[],
  before: readonly { id: string; featured: boolean }[],
  saved: readonly SectionOverrideWrite[],
): components['schemas']['SectionOverrideSet'] {
  const savedFor = overridesByRow(saved);
  const ordered =
    rows.some((row, index) => row.id !== before[index]?.id) ||
    [...savedFor.values()].some(
      ({ section_id, position }) => section_id && typeof position === 'number',
    );
  const known = rows.filter((row) => !row.is_custom || savedFor.has(row.id));
  const overrides = known.flatMap((row, index): SectionOverrideWrite[] => {
    const override = savedFor.get(row.id);
    const was = before.find(({ id }) => id === row.id)!;
    const chosen = row.featured !== was.featured;
    const chosenBefore = typeof override?.featured === 'boolean';
    const wanted = {
      hidden: row.hidden,
      ...(ordered ? { position: index } : {}),
      ...(chosen || chosenBefore ? { featured: row.featured } : {}),
    };
    if (override) {
      const kept: Partial<SectionOverride> = { ...override, ...wanted };
      delete kept.created_at;
      delete kept.updated_at;
      return [kept];
    }
    if (!row.hidden && !ordered && !chosen) return [];
    return [{ id: uuidV4(), section_id: row.id, ...wanted }];
  });
  return { listed_ids: known.map((row) => row.id), overrides };
}
