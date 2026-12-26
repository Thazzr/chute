import { FocusIndexMemory } from '../../ui/media/scroll';

/** Where the calendar was left; it lives with the shell's memory while another screen covers it. */
export class CalendarMemory {
  private monday: string | null = null;
  private day: string | null = null;
  /** The focused card of every day's row. */
  readonly cards = new FocusIndexMemory();

  /** The shown week, as its Monday; null before the viewer has gone to another one. */
  get week(): string | null {
    return this.monday;
  }

  /** The day whose row the page stood at; null while it stood at the controls. */
  get row(): string | null {
    return this.day;
  }

  rememberWeek(monday: string): void {
    this.monday = monday;
  }

  rememberRow(day: string | null): void {
    this.day = day;
  }
}
