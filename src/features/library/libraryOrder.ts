/**
 * Which libraries the app shows and in which order, from the profile's two list settings
 * (`ui.disabled_library_ids`, `ui.library_order`). The API's library ids are strings and the
 * settings store them as positive integers, so ids are compared as strings and written as numbers.
 */

/** The id lists as the settings store them: positive integers, each once, in the order given. */
function cleanIds(values: readonly unknown[]): number[] {
  const ids: number[] = [];
  for (const value of values) {
    // The `typeof` check only narrows `unknown` to a number for the checks that follow.
    if (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 1 &&
      !ids.includes(value)
    ) {
      ids.push(value);
    }
  }
  return ids;
}

/**
 * Reads a stored id list: an array, or a string that holds the JSON of one (an old form). Anything
 * unusable inside it is dropped; null and anything that is no list count as none.
 */
export function parseLibraryIds(raw: unknown): number[] | null {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? cleanIds(parsed) : null;
    } catch {
      return null;
    }
  }
  return Array.isArray(raw) ? cleanIds(raw) : null;
}

interface Listed {
  id: string;
}

const toNumber = (library: Listed) => Number(library.id);

const asStrings = (ids: readonly number[] | null) => new Set((ids ?? []).map(String));

/** The libraries the profile did not hide, in the order they came. */
export function shownLibraries<L extends Listed>(
  libraries: readonly L[],
  hidden: readonly number[] | null,
): L[] {
  const hiddenIds = asStrings(hidden);
  return libraries.filter((library) => !hiddenIds.has(library.id));
}

/**
 * The libraries the profile's order names come first, in that order; the others follow in the order
 * they came. An id in the order that matches no library is ignored, and an empty order changes nothing.
 */
export function orderedLibraries<L extends Listed>(
  libraries: readonly L[],
  order: readonly number[] | null,
): L[] {
  const named = (order ?? []).map(String);
  const first = named.flatMap((id) => libraries.filter((library) => library.id === id));
  return [...first, ...libraries.filter((library) => !named.includes(library.id))];
}

/** What the app shows: the libraries the profile did not hide, in its order. */
export function arrangedLibraries<L extends Listed>(
  libraries: readonly L[],
  hidden: readonly number[] | null,
  order: readonly number[] | null,
): L[] {
  return orderedLibraries(shownLibraries(libraries, hidden), order);
}

/**
 * The hidden list to write after hiding or showing one library: the hidden ids that belong to a
 * listed library (a stale id is dropped), plus or minus this one, in the server's list order.
 */
export function hiddenAfterToggle(
  listed: readonly Listed[],
  hidden: readonly number[] | null,
  id: string,
  hide: boolean,
): number[] {
  const hiddenIds = asStrings(hidden);
  return cleanIds(
    listed
      .filter((library) => (library.id === id ? hide : hiddenIds.has(library.id)))
      .map(toNumber),
  );
}

/** The hidden list that hides every listed library, in the server's list order. */
export function allHidden(listed: readonly Listed[]): number[] {
  return cleanIds(listed.map(toNumber));
}

/** The order to write after moving one library a step (the ids of all listed ones, hidden included). */
export function orderAfterMove(inOrder: readonly Listed[], id: string, step: -1 | 1): number[] {
  const ids = inOrder.map((library) => library.id);
  const from = ids.indexOf(id);
  const to = from + step;
  // The buttons that would move a library past an end do nothing, so `to` is always in the list.
  [ids[from], ids[to]] = [ids[to]!, ids[from]!];
  return cleanIds(ids.map(Number));
}
