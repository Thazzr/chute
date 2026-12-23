import { FocusIndexMemory } from '../../ui/media/scroll';
import { DEFAULT_LIST, PERSONAL_LISTS, type ListSelection, type PersonalList } from './lists';

/**
 * What the tab of the viewer's own lists remembers for the session: the view it showed, the sort and
 * type of each view and, through `indices`, the focused card of each grid. It lives with the shell's
 * memory, like the library tabs' (LibraryMemory).
 */
export class ListsMemory {
  private shown: PersonalList = PERSONAL_LISTS[0];
  private readonly selections = new Map<PersonalList, ListSelection>();
  readonly indices = new FocusIndexMemory();

  get view(): PersonalList {
    return this.shown;
  }

  show(list: PersonalList): void {
    this.shown = list;
  }

  selectionOf(list: PersonalList): ListSelection {
    return this.selections.get(list) ?? DEFAULT_LIST;
  }

  select(list: PersonalList, selection: ListSelection): void {
    this.selections.set(list, selection);
  }

  reset(): void {
    this.shown = PERSONAL_LISTS[0];
    this.selections.clear();
    this.indices.clear();
  }
}
