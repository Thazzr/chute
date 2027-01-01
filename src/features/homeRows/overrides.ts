import type { components } from '../../api/generated/schema';
import { uuidV4 } from '../../playback/uuid';

type SectionOverride = components['schemas']['SectionOverride'];
export type SectionOverrideWrite = components['schemas']['SectionOverrideWrite'];

/**
 * What to save so that the page's rows stand in the order of `rows`, each shown or hidden as it says
 * there. `idsBefore` is the order as it was read, `saved` the profile's saved overrides. Every row is
 * listed, which tells the server to keep the overrides of the rows that are not on the page. The
 * owner's rows the profile never changed are not sent, and have no position until the profile orders
 * the page, so that a later change of the owner still arrives.
 *
 * A row of the profile's own that `saved` does not hold is neither listed nor sent: listed without
 * its override, the server would delete it.
 */
export function overridesToSave(
  rows: readonly { id: string; hidden: boolean; is_custom: boolean }[],
  idsBefore: readonly string[],
  saved: readonly SectionOverrideWrite[],
): components['schemas']['SectionOverrideSet'] {
  // A row of the profile's own is its override and names no section. Of several overrides of one
  // section the last counts.
  const savedFor = new Map(saved.map((override) => [override.section_id || override.id, override]));
  const ordered =
    rows.some((row, index) => row.id !== idsBefore[index]) ||
    [...savedFor.values()].some(
      ({ section_id, position }) => section_id && typeof position === 'number',
    );
  const known = rows.filter((row) => !row.is_custom || savedFor.has(row.id));
  const overrides = known.flatMap((row, index): SectionOverrideWrite[] => {
    const wanted = { hidden: row.hidden, ...(ordered ? { position: index } : {}) };
    const override = savedFor.get(row.id);
    if (override) {
      const kept: Partial<SectionOverride> = { ...override, ...wanted };
      delete kept.created_at;
      delete kept.updated_at;
      return [kept];
    }
    if (!row.hidden && !ordered) return [];
    return [{ id: uuidV4(), section_id: row.id, ...wanted }];
  });
  return { listed_ids: known.map((row) => row.id), overrides };
}
