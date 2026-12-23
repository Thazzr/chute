import { FocusIndexMemory } from '../../ui/media/scroll';
import {
  OWN_ORDER,
  PERSONAL_LISTS,
  type ListOrder,
  type ListType,
  type PersonalList,
} from './lists';

/**
 * One stay on a view, from entering it until another view or tab takes its place. A title opened from
 * the list does not end it.
 */
export interface ListVisit {
  /**
   * The sort chosen in this stay. Coming back from a title asks for the list by it again, as the
   * web's address does, and so finds every page that was read. The next stay asks the server.
   */
  order?: ListOrder;
}

/**
 * What the tab of the viewer's own lists remembers for the session: the view it showed, the type of
 * each view, the sort of each view the server does not save it for and, through `indices`, the
 * focused card of each grid. It lives with the shell's memory, like the library tabs' (LibraryMemory).
 */
export class ListsMemory {
  private shown: PersonalList = PERSONAL_LISTS[0];
  private readonly orders = new Map<PersonalList, ListOrder>();
  private readonly types = new Map<PersonalList, ListType>();
  private current: ListVisit = {};
  readonly indices = new FocusIndexMemory();

  get view(): PersonalList {
    return this.shown;
  }

  get visit(): ListVisit {
    return this.current;
  }

  show(list: PersonalList): void {
    // OK on the segment that is selected changes nothing.
    if (list !== this.shown) this.endVisit();
    this.shown = list;
  }

  endVisit(): void {
    this.current = {};
  }

  orderOf(list: PersonalList): ListOrder {
    return this.orders.get(list) ?? OWN_ORDER;
  }

  setOrder(list: PersonalList, order: ListOrder): void {
    // Also for the visit: it stays when the server says only later that it saves this list's sort.
    this.current.order = order;
    this.orders.set(list, order);
  }

  typeOf(list: PersonalList): ListType {
    return this.types.get(list) ?? 'all';
  }

  setType(list: PersonalList, type: ListType): void {
    this.types.set(list, type);
  }

  reset(): void {
    this.shown = PERSONAL_LISTS[0];
    this.orders.clear();
    this.types.clear();
    this.endVisit();
    this.indices.clear();
  }
}
