import { FocusIndexMemory } from '../../ui/media/scroll';
import { MAX_QUERY_LENGTH, type Segment } from './info';

/**
 * What the search screen remembers while a title, person or box set page covers it: the typed text,
 * the segment, the last key of the keyboard and, through `indices`, the focused card of each
 * results block. It lives with the shell's memory, because the screen stack unmounts the shell
 * while another page is open. The results themselves come back from the query cache. Another page with
 * the same field names its own segments (`S`); every one of them starts on "all".
 */
export class SearchMemory<S extends string = Segment> {
  private text = '';
  private current: S | 'all' = 'all';
  private key: string | undefined;
  readonly indices = new FocusIndexMemory();

  get query(): string {
    return this.text;
  }

  /** The last key of the keyboard that had the focus. */
  get lastKey(): string | undefined {
    return this.key;
  }

  rememberKey(id: string): void {
    this.key = id;
  }

  get segment(): S | 'all' {
    return this.current;
  }

  /** New text starts new results: their cards are all different, so the old focus positions go. */
  setQuery(text: string): void {
    this.text = text.slice(0, MAX_QUERY_LENGTH);
    this.indices.clear();
  }

  setSegment(segment: S | 'all'): void {
    this.current = segment;
    this.indices.clear();
  }
}
