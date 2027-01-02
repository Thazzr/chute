import { SearchMemory } from '../../search/searchMemory';
import type { PickerTab } from './rows';

/** What a visit of the picker remembers while a title covers it: the text, the tab, the row and card. */
export type PickerEntryMemory = SearchMemory<PickerTab | 'search'>;

/** One per entry of the screen stack (see DetailMemory): a picker that is opened again starts anew. */
export class PickerMemory {
  private readonly entries = new WeakMap<object, PickerEntryMemory>();

  of(entry: object): PickerEntryMemory {
    let memory = this.entries.get(entry);
    if (!memory) {
      memory = new SearchMemory();
      this.entries.set(entry, memory);
    }
    return memory;
  }
}
