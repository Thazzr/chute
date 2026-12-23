import { useT, type MessageKey } from '../../i18n';
import { PanelList } from './PanelList';

/**
 * The list of sorts over a grid. The current one is marked with its direction; choosing it again
 * reverses it, choosing another one starts that sort in its usual direction.
 */
export function SortList<K extends string>({
  sorts,
  labels,
  sort,
  descending,
  onChoose,
}: {
  sorts: readonly K[];
  labels: Record<K, MessageKey>;
  sort: K;
  /** Undefined for an order that has no direction (a list's own). */
  descending: boolean | undefined;
  onChoose: (sort: K) => void;
}) {
  const t = useT();
  const mark =
    descending === undefined
      ? '✓'
      : `${descending ? '↓' : '↑'} ${t(descending ? 'library.sort.descending' : 'library.sort.ascending')}`;
  return (
    <PanelList
      id="sort"
      heading={t('library.sort.heading')}
      rows={sorts.map((key) => ({
        id: key,
        label: t(labels[key]),
        current: key === sort,
        onChoose: () => onChoose(key),
      }))}
      mark={mark}
    />
  );
}
