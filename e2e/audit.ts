// The reachability audit: explores a screen with the arrow keys only and reports every interactive
// element the keys never reached. Used by reachability/harness.ts; audit.selftest.spec.ts proves on small
// pages of its own that each kind of failure is reported.
//
// The exploration is a depth-first walk over "focus states". A node is the element that holds the
// focus; an edge is "this arrow key moves the focus from A to B". From each node every arrow key is
// pressed once. To press the next key on a node the walk has left, it first goes back to it:
// along a known key path from where it stands, else by hovering it with the mouse (the app's
// pointer path sets the focus without scrolling), else by a DOM focus() on its element (or, when
// the element is not mounted, on the nearest mounted node of its own key path, followed by the
// rest of that path), else by reloading the screen and replaying the shortest known key path from
// its start. OK is never pressed here: sub-screens are opened by the screen's own `open` and
// audited as screens of their own.
//
// What counts as reached: an element the focus ARRIVED at by an arrow key. The element that holds
// the focus when the screen opens is not reached by that alone (a screen whose only way in is the
// focus it grabs would pass); it has to be reached again from somewhere else, unless it is the
// only interactive element of the screen. A hover or a DOM focus() back to a known node (or a
// reload) only positions the walk and never counts: the walk's own keys decide what is reached, so
// an element that only a script can focus is still reported.
//
// With a `scope` the walk stays inside that element: a key that moves the focus out of it is
// recorded as leaving (`AuditResult.left`) and not followed; the walk comes back with a focus() on
// the node it needs.
//
// While a modal dialog, or an overlay marked with `data-focus-trap` (see `boundary` in FocusGroup.tsx),
// is open, a key that puts the focus on anything outside it is a failure of its own kind
// (`AuditResult.leftDialog`), on every screen, with or without a scope. A key that closes it leaves
// none open and is fine.
//
// After the walk, Back is pressed once in every overlay (a dialog or a menu) the focus was in, and the
// focus has to stay where that put it (`AuditResult.unsettled`): the same element once the navigation
// library's delayed restore is over, and one the arrow keys still move away from. Back is tried in
// overlays only, because elsewhere it leaves the screen, and once per overlay, because OK is never
// pressed here and the overlay therefore has one opener.
//
// Alongside, a report-only direction check (it never fails a test): dead directions next to an
// element, skipped nearer neighbours and moves whose reverse does not return.
//
// Cards of a row or grid are a uniform list: a row counts as reached when any of its cards is. The
// walk therefore expands only a few cards per row, plus one run along the row and one down the grid
// so that the controls at their ends (Explore all, the alphabet rail) are found.
import type { Page } from '@playwright/test';

export type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
const ARROWS: readonly Arrow[] = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'];

/** How many cards of one row or grid are expanded in every direction. */
const CARDS_EXPANDED = 4;
/** A run along a row or down a grid stops here even when the cards go on. */
const RUN_LIMIT = 60;
/** The audit of one screen fails when it needs more key presses than this (a runaway walk). */
const PRESS_LIMIT = 1200;
/**
 * How long the focus is watched after Back closed an overlay. The navigation library restores a focus
 * it believes lost 300 ms after the element went; this is past it.
 */
const RESTORE_WAIT_MS = 400;
/** The longest known key path the walk takes from where it stands before it hovers or reloads. */
const PATH_LIMIT = 6;

const OPPOSITE: Record<Arrow, Arrow> = {
  ArrowUp: 'ArrowDown',
  ArrowDown: 'ArrowUp',
  ArrowLeft: 'ArrowRight',
  ArrowRight: 'ArrowLeft',
};

type Box = AuditItem['box'];

/**
 * The distance along the key's axis from `from` to the near edge (`gap`) and the far edge (`end`)
 * of `other`, when it lies ahead of it and overlaps its row (Left/Right) or column (Up/Down)
 * band; otherwise both are null.
 */
function bandGap(
  from: Box,
  other: Box,
  key: Arrow,
): { gap: number; end: number } | { gap: null; end: null } {
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const [start, size, crossStart, crossSize] = horizontal
    ? (['x', 'width', 'y', 'height'] as const)
    : (['y', 'height', 'x', 'width'] as const);
  const overlap =
    Math.min(from[crossStart] + from[crossSize], other[crossStart] + other[crossSize]) -
    Math.max(from[crossStart], other[crossStart]);
  if (overlap <= 4) return { gap: null, end: null };
  const forward = key === 'ArrowRight' || key === 'ArrowDown';
  const gap = forward
    ? other[start] - (from[start] + from[size])
    : from[start] - (other[start] + other[size]);
  return gap >= -2
    ? { gap: Math.max(gap, 0), end: Math.max(gap, 0) + other[size] }
    : { gap: null, end: null };
}

export interface AuditItem {
  id: string;
  name: string;
  role: string;
  testId: string;
  box: { x: number; y: number; width: number; height: number };
  /** The row or grid a card belongs to; null for every other control. */
  card: string | null;
}

/** An element as the reports print it. */
export const describeItem = (item: AuditItem) => `${item.role} "${item.name}"`;
/** The focus as the reports print it. */
const describeFocus = (item: AuditItem | null) => (item ? describeItem(item) : 'nothing visible');

/** One finding of the report-only direction check. */
export interface DirectionFinding {
  kind: 'dead direction' | 'skipped neighbour' | 'reverse differs';
  from: string;
  key: Arrow;
  detail: string;
}

interface Observation {
  /** The focused interactive element, null when nothing (or the page body) has the focus. */
  focus: AuditItem | null;
  /** Nothing at all has the focus (it is on the page body): the keys have nothing to start from. */
  nothingFocused: boolean;
  /** A modal dialog or a marked overlay is open and the focused element is not inside one. */
  outsideDialog: boolean;
  /** The innermost dialog or menu that holds the focus, by its test id or name; null outside one. */
  overlay: string | null;
  items: AuditItem[];
}

// Runs in the page. An element is interactive when it is visible, enabled and either marked by the
// app's `Focusable` (a `data-focus-key`) or one a pointer could activate: a control, a link, an
// ARIA widget role. Elements inside the window must also be hit-testable (not covered by a dialog).
const OBSERVE = `(async (args) => {
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, args.settleMs))),
  );
  const SELECTOR = [
    'button', 'a[href]', 'input', 'select', 'textarea', '[data-focus-key]',
    '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=menuitemradio]',
    '[role=menuitemcheckbox]', '[role=option]', '[role=checkbox]', '[role=switch]', '[role=radio]',
    '[role=slider]',
  ].join(',');
  const IMPLICIT = { button: 'button', a: 'link', select: 'combobox', textarea: 'textbox' };
  const roleOf = (el) =>
    el.getAttribute('role') ||
    (el.tagName === 'INPUT' ? (el.type === 'checkbox' ? 'checkbox' : 'textbox') : '') ||
    IMPLICIT[el.tagName.toLowerCase()] ||
    'generic';
  const text = (el) => (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
  const nameOf = (el) => {
    const label = el.getAttribute('aria-label');
    if (label) return label;
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const joined = by.split(' ').map((id) => text(document.getElementById(id) || el)).join(' ').trim();
      if (joined) return joined;
    }
    if (el.labels && el.labels.length) return text(el.labels[0]);
    return text(el) || el.getAttribute('title') || el.getAttribute('placeholder') || '';
  };
  const cardGroup = (el) => {
    if (!el.classList.contains('card')) return null;
    const key = el.getAttribute('data-focus-key') || '';
    if (key.endsWith(':explore')) return null;
    const parts = key.split(':');
    return parts[0] === 'card' && parts[1] ? parts[1] : parts.slice(0, -1).join(':') || 'cards';
  };
  const root = args.scope ? document.querySelector(args.scope) : document;
  const found = new Set(root ? root.querySelectorAll(SELECTOR) : []);
  // Elements that only look clickable (a pointer cursor over a plain element) count too.
  if (root) {
    for (const el of root.querySelectorAll('*')) {
      if (getComputedStyle(el).cursor !== 'pointer') continue;
      if (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer') continue;
      found.add(el);
    }
  }
  const active = document.activeElement;
  const activeUsable = active && active !== document.body && root && root.contains(active);
  if (activeUsable) found.add(active);
  const seen = new Map();
  const items = [];
  const byElement = new Map();
  for (const el of found) {
    const rect = el.getBoundingClientRect();
    const marked = el.hasAttribute('data-focus-key');
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (rect.width === 0 || rect.height === 0) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    // A control inside another one (the chips of a settings row) is a part of it, not a stop of its own.
    if (el.parentElement && el.parentElement.closest(SELECTOR)) continue;
    const left = Math.max(rect.left, 0);
    const top = Math.max(rect.top, 0);
    const right = Math.min(rect.right, window.innerWidth);
    const bottom = Math.min(rect.bottom, window.innerHeight);
    const inView = right > left && bottom > top;
    if (inView && !marked && el !== active) {
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      if (!hit || !el.contains(hit)) continue;
    }
    const role = roleOf(el);
    const name = nameOf(el);
    const key = el.getAttribute('data-focus-key');
    let id;
    if (key) id = 'k:' + key;
    else {
      const signature = 'e:' + el.tagName.toLowerCase() + '|' + role + '|' + name;
      const n = (seen.get(signature) || 0) + 1;
      seen.set(signature, n);
      id = signature + '#' + n;
    }
    const item = {
      id, name, role,
      testId: el.getAttribute('data-testid') || '',
      box: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
      card: cardGroup(el),
    };
    items.push(item);
    byElement.set(el, item);
  }
  const shown = (selector) =>
    [...document.querySelectorAll(selector)].filter((el) =>
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
    );
  // A dialog can lie over a marked menu that stays shown (the player's subtitle appearance): the menu
  // is behind it then, and no place the focus may go to.
  const dialogs = shown('[role="dialog"][aria-modal="true"]');
  const traps = dialogs.length > 0 ? dialogs : shown('[data-focus-trap]');
  const overlay = active && active.closest('[role="dialog"], [role="menu"]');
  const nothingFocused = !active || active === document.body;
  return {
    focus: (activeUsable && byElement.get(active)) || null,
    nothingFocused,
    outsideDialog: !nothingFocused && traps.length > 0 && !traps.some((el) => el.contains(active)),
    overlay: overlay ? overlay.getAttribute('data-testid') || nameOf(overlay) : null,
    items,
  };
})`;

// Runs in the page: the centre of the element with this id, when a pointer could hit it.
const LOCATE = `(async (args) => {
  const el = document.querySelector('[data-focus-key="' + args.key + '"]');
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const left = Math.max(rect.left, 0);
  const top = Math.max(rect.top, 0);
  const right = Math.min(rect.right, window.innerWidth);
  const bottom = Math.min(rect.bottom, window.innerHeight);
  if (right <= left || bottom <= top) return null;
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  const hit = document.elementFromPoint(x, y);
  return hit && el.contains(hit) ? { x, y } : null;
})`;

// Runs in the page: puts the focus on the element with this key, without scrolling (the app moves
// its own views); true when it holds the focus afterwards. The element can be a whole page away, so
// it waits until the app has slid it into view: the next key must not start from the old layout.
const FOCUS = `(async (args) => {
  const el = document.querySelector('[data-focus-key="' + args.key + '"]');
  if (!el) return false;
  el.focus({ preventScroll: true });
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const slides = document.getAnimations().filter((one) => one instanceof CSSTransition);
  await Promise.allSettled(slides.map((one) => one.finished));
  return document.activeElement === el;
})`;

// Runs in the page: takes the focus off the focused element and gives it back, so that the app hears of
// it and its navigation stands on that element again.
const REFOCUS = `(() => {
  const el = document.activeElement;
  el.blur();
  el.focus({ preventScroll: true });
})()`;

export interface Screen {
  name: string;
  /** Selector of the dialog or panel the screen is; elements outside it are not part of it. */
  scope?: string;
  /** Lands on the screen from a fresh page load, and returns once it has settled. */
  open(page: Page): Promise<void>;
}

export interface AuditResult {
  /** Every interactive element seen on the screen at any point of the walk. */
  seen: AuditItem[];
  reached: ReadonlySet<string>;
  /** Interactive elements no arrow key reached (a row or grid counts once, as its first card). */
  unreached: AuditItem[];
  presses: number;
  /** How often the walk had to reload the screen (`start()` after the first look) to get back. */
  reloads: number;
  /** Key presses that left nothing in the screen focused. */
  lost: string[];
  /** Key presses that moved the focus out of the screen's `scope` (not followed). */
  left: string[];
  /** Key presses after which a modal dialog or a marked overlay was open and the focus outside it. */
  leftDialog: string[];
  /** Overlays after whose close by Back the focus did not stay, or no arrow key moved it any more. */
  unsettled: string[];
  /** How many overlays were closed by Back to see that. */
  closed: number;
  /** Overlays the check could not finish: not reached again, or no arrow key leads off the opener. */
  unprobed: number;
  /** Report-only: where the keys do not do what the layout suggests. */
  directions: DirectionFinding[];
}

interface Node {
  item: AuditItem;
  /** The keys that lead here from the screen's start. */
  path: Arrow[];
  /** The nodes along that path, the screen's first node up to this node's parent. */
  trail: string[];
  tried: Set<Arrow>;
  /** A node the walk failed to come back to twice: its remaining keys are dropped. */
  failures: number;
}

export async function auditScreen(page: Page, screen: Screen): Promise<AuditResult> {
  const settleMs = 30;
  const observeIn = async (scope: string | null): Promise<Observation> =>
    (await page.evaluate(`(${OBSERVE})(${JSON.stringify({ scope, settleMs })})`)) as Observation;
  const observe = () => observeIn(screen.scope ?? null);

  const seen = new Map<string, AuditItem>();
  const reached = new Set<string>();
  const nodes = new Map<string, Node>();
  const edges = new Map<string, Map<Arrow, string>>();
  const groups = new Map<string, { expanded: number; runRight: boolean; runDown: boolean }>();
  const stack: Node[] = [];
  let presses = 0;
  let reloads = 0;
  const lost: string[] = [];
  const left: string[] = [];
  const leftDialog: string[] = [];
  /** The first node the walk met in each overlay. */
  const overlays = new Map<string, Node>();
  const unsettled: string[] = [];
  let closed = 0;
  let unprobed = 0;
  let current: string | null = null;

  const directions: DirectionFinding[] = [];
  let last: Observation | null = null;
  /** `arrived`: the focus got there by an arrow key (a hover, a reload or the first look do not count). */
  const record = (obs: Observation, arrived: boolean) => {
    last = obs;
    for (const item of obs.items) seen.set(item.id, item);
    if (obs.focus) {
      seen.set(obs.focus.id, obs.focus);
      if (arrived) reached.add(obs.focus.id);
    }
    return obs.focus?.id ?? null;
  };
  /** The direction check of one key press, from what the screen showed just before it. */
  const checkMove = (before: Observation, key: Arrow, after: Observation) => {
    const from = before.focus!;
    const to = after.focus;
    const ahead = before.items
      .filter((item) => item.id !== from.id)
      .map((item) => ({ item, ...bandGap(from.box, item.box, key) }))
      .filter((entry): entry is { item: AuditItem; gap: number; end: number } => entry.gap !== null)
      .sort((a, b) => a.gap - b.gap);
    const nearest = ahead[0];
    if (!nearest) return;
    if (!to || to.id === from.id) {
      directions.push({
        kind: 'dead direction',
        from: describeItem(from),
        key,
        detail: `${describeItem(nearest.item)} lies ${Math.round(nearest.gap)} px ahead in its band`,
      });
      return;
    }
    const target = before.items.find((item) => item.id === to.id);
    if (!target) return;
    const gap = bandGap(from.box, target.box, key).gap ?? Infinity;
    // Skipped only when the nearer element lies wholly before the target (not in the same row).
    if (nearest.end <= gap + 2 && nearest.item.id !== to.id) {
      directions.push({
        kind: 'skipped neighbour',
        from: describeItem(from),
        key,
        detail: `went to ${describeItem(to)}, past ${describeItem(nearest.item)}`,
      });
    }
  };
  const press = async (key: Arrow) => {
    presses += 1;
    if (presses > PRESS_LIMIT)
      throw new Error(`audit of "${screen.name}" needs over ${PRESS_LIMIT} key presses`);
    const before = current;
    const beforeObs: Observation | null = last;
    await page.keyboard.press(key);
    const obs = await observe();
    // A press that leaves the focus where it was arrives nowhere.
    current = record(obs, obs.focus?.id !== before);
    if (beforeObs?.focus) checkMove(beforeObs, key, obs);
    if (screen.scope && before !== null && obs.focus === null && !obs.nothingFocused) {
      const from = seen.get(before)!;
      left.push(`${key} from ${describeItem(from)}`);
    }
    const checkDialog = (now: Observation) => {
      if (before !== null && now.outsideDialog)
        leftDialog.push(`${key} from ${describeItem(seen.get(before)!)}`);
    };
    checkDialog(obs);
    // An arrow key that leaves nothing focused strands the viewer, unless the next key brings the
    // focus back (the player's overlay hides after a while, and a key shows it again).
    if (before !== null && obs.nothingFocused) {
      const from = seen.get(before);
      await page.keyboard.press(key === 'ArrowDown' ? 'ArrowUp' : 'ArrowDown');
      presses += 1;
      const again = await observe();
      current = record(again, again.focus?.id !== before);
      checkDialog(again);
      if (again.nothingFocused) {
        lost.push(`${key} from ${from ? `${from.role} "${from.name}"` : before}`);
      }
    }
    return current;
  };
  const discover = (id: string, from: Node | null, key: Arrow | null) => {
    if (from && key) {
      const map = edges.get(from.item.id) ?? new Map<Arrow, string>();
      map.set(key, id);
      edges.set(from.item.id, map);
    }
    if (nodes.has(id)) return nodes.get(id)!;
    const item = seen.get(id)!;
    const node: Node = {
      item,
      path: from && key ? [...from.path, key] : [],
      trail: from ? [...from.trail, from.item.id] : [],
      tried: new Set(),
      failures: 0,
    };
    nodes.set(id, node);
    stack.push(node);
    const overlay = last?.overlay;
    if (overlay && !overlays.has(overlay)) overlays.set(overlay, node);
    return node;
  };

  const start = async () => {
    await screen.open(page);
    if (screen.scope && (await page.locator(screen.scope).count()) === 0) {
      throw new Error(`audit of "${screen.name}": its scope "${screen.scope}" matches nothing`);
    }
    current = record(await observe(), false);
  };

  /** Known edges from `from` to `to`, shortest first, at most PATH_LIMIT keys. */
  const knownPath = (from: string, to: string): Arrow[] | null => {
    const queue: { id: string; keys: Arrow[] }[] = [{ id: from, keys: [] }];
    const visited = new Set([from]);
    while (queue.length) {
      const { id, keys } = queue.shift()!;
      if (id === to) return keys;
      if (keys.length >= PATH_LIMIT) continue;
      for (const [key, next] of edges.get(id) ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        queue.push({ id: next, keys: [...keys, key] });
      }
    }
    return null;
  };

  /** Positions the walk on `id` with a DOM focus(); like a hover it never counts as reached. */
  const focusDirect = async (id: string): Promise<boolean> => {
    if (!id.startsWith('k:')) return false;
    const focused = (await page.evaluate(
      `(${FOCUS})(${JSON.stringify({ key: id.slice(2) })})`,
    )) as boolean;
    if (!focused) return false;
    current = record(await observe(), false);
    return current === id;
  };

  const goTo = async (node: Node): Promise<boolean> => {
    const id = node.item.id;
    if (current === id) return true;
    const keys = current === null ? null : knownPath(current, id);
    if (keys) {
      for (const key of keys) await press(key);
      if (current === id) return true;
    }
    if (id.startsWith('k:')) {
      const point = (await page.evaluate(
        `(${LOCATE})(${JSON.stringify({ key: id.slice(2) })})`,
      )) as { x: number; y: number } | null;
      if (point) {
        await page.mouse.move(point.x - 2, point.y);
        await page.mouse.move(point.x, point.y);
        current = record(await observe(), false);
        if (current === id) return true;
      }
    }
    // A DOM focus() on the node, or on the nearest ancestor of its path that is mounted (a settings
    // row whose section is not open), spares the reload; the keys left on the path are pressed. When
    // they lead elsewhere (a key of the walk changed what the screen shows), the ancestors further
    // up lead there too, so only the reload is left.
    for (let depth = node.trail.length; depth >= 0; depth -= 1) {
      const target = depth === node.trail.length ? id : node.trail[depth]!;
      if (!(await focusDirect(target))) continue;
      for (const key of node.path.slice(depth)) await press(key);
      if (current === id) return true;
      break;
    }
    reloads += 1;
    await start();
    for (const key of node.path) await press(key);
    return current === id;
  };

  /** Presses `key` again and again while the focus lands on another card of the same row or grid. */
  const run = async (from: Node, key: Arrow) => {
    const group = from.item.card;
    let last = from;
    for (let step = 0; step < RUN_LIMIT; step += 1) {
      const id = await press(key);
      if (id === null || id === last.item.id) return;
      const node = discover(id, last, key);
      if (node.item.card !== group) return;
      last = node;
    }
  };

  /** Presses the arrow keys in turn until one moves the focus off `id`. */
  const arrowMoves = async (id: string): Promise<boolean> => {
    for (const key of ARROWS) {
      presses += 1;
      await page.keyboard.press(key);
      if ((await observeIn(null)).focus?.id !== id) return true;
    }
    return false;
  };

  /**
   * Closes the overlay `node` is in with Back and checks that the focus stays where that put it. It
   * looks at the whole page (the overlay may be the screen's scope), so nothing it sees counts for
   * the walk.
   */
  const checkClose = async (node: Node) => {
    if (!(await goTo(node))) {
      unprobed += 1;
      return;
    }
    const before = await observeIn(null);
    presses += 1;
    await page.keyboard.press('Escape');
    // Wherever the focus is now, the walk has to find its own way back.
    current = null;
    const early = await observeIn(null);
    if (early.focus?.id === before.focus?.id) return;
    closed += 1;
    await page.waitForTimeout(RESTORE_WAIT_MS);
    const late = await observeIn(null);
    const keys = [...node.path, 'Back'].join(', ');
    const at = `from ${describeItem(node.item)} (keys: ${keys}) the focus was on ${describeFocus(early.focus)}`;
    if (!late.focus || late.focus.id !== early.focus?.id) {
      unsettled.push(`${at} and went to ${describeFocus(late.focus)}`);
      return;
    }
    if (await arrowMoves(late.focus.id)) return;
    // Dead keys, or an element no key leads away from: they were dead when they work once the focus
    // has been set again.
    await page.evaluate(REFOCUS);
    if (await arrowMoves(late.focus.id)) {
      unsettled.push(`${at}, and no arrow key moved the focus until it was set again`);
    } else unprobed += 1;
  };

  const next = (node: Node): Arrow | undefined => ARROWS.find((key) => !node.tried.has(key));
  const expandable = (node: Node): boolean => node.failures < 2 && next(node) !== undefined;

  await start();
  const first = current === null ? undefined : seen.get(current);
  // A screen that lands with nothing focused is a gap in itself: no key has anywhere to start.
  if (!first) throw new Error(`audit of "${screen.name}": nothing has the focus after it opened`);
  discover(first.id, null, null);

  while (stack.length) {
    let node = current === null ? undefined : nodes.get(current);
    if (!node || !expandable(node)) {
      while (stack.length && !expandable(stack[stack.length - 1]!)) stack.pop();
      node = stack[stack.length - 1];
      if (!node) break;
    }
    const key = next(node)!;
    const group = node.item.card;
    const state =
      group === null
        ? null
        : (groups.get(group) ?? { expanded: 0, runRight: false, runDown: false });
    if (group !== null && state) groups.set(group, state);
    const runs =
      state !== null &&
      ((key === 'ArrowRight' && !state.runRight) || (key === 'ArrowDown' && !state.runDown));
    if (state && !runs && node.tried.size === 0) {
      // A card beyond the first few of its row is not expanded: its row is reached anyway.
      if (state.expanded >= CARDS_EXPANDED) {
        ARROWS.forEach((k) => node.tried.add(k));
        continue;
      }
      state.expanded += 1;
    }
    node.tried.add(key);
    if (!(await goTo(node))) {
      node.failures += 1;
      node.tried.delete(key);
      continue;
    }
    if (state && runs) {
      if (key === 'ArrowRight') state.runRight = true;
      else state.runDown = true;
      await run(node, key);
      continue;
    }
    const before = node.item.id;
    const id = await press(key);
    if (id === null || id === before) continue;
    discover(id, node, key);
  }

  for (const node of overlays.values()) await checkClose(node);

  // A screen with one interactive element has nowhere to arrive from.
  if (seen.size === 1) for (const id of seen.keys()) reached.add(id);

  // A move whose reverse key does not lead back.
  for (const [fromId, keys] of edges) {
    for (const [key, toId] of keys) {
      const back = edges.get(toId)?.get(OPPOSITE[key]);
      if (back !== undefined && back !== fromId) {
        const from = seen.get(fromId)!;
        const to = seen.get(toId)!;
        const returned = seen.get(back)!;
        directions.push({
          kind: 'reverse differs',
          from: describeItem(from),
          key,
          detail: `${describeItem(to)}, and ${OPPOSITE[key]} from there goes to ${describeItem(returned)}`,
        });
      }
    }
  }

  // A card counts through its row: unreached cards of a row that was reached are fine.
  const reachedGroups = new Set<string>();
  for (const item of seen.values())
    if (item.card && reached.has(item.id)) reachedGroups.add(item.card);
  const reportedGroups = new Set<string>();
  const unreached = [...seen.values()].filter((item) => {
    if (reached.has(item.id)) return false;
    if (item.card) {
      if (reachedGroups.has(item.card) || reportedGroups.has(item.card)) return false;
      reportedGroups.add(item.card);
    }
    return true;
  });
  return {
    seen: [...seen.values()],
    reached,
    unreached,
    presses,
    reloads,
    lost: [...new Set(lost)],
    left: [...new Set(left)],
    leftDialog: [...new Set(leftDialog)],
    unsettled,
    closed,
    unprobed,
    directions,
  };
}

export interface KnownGap {
  screen: string;
  /** `role "accessible name"`, as the failure message prints it. */
  element: string;
  note: string;
}

/**
 * What one screen's audit fails on: every finding that is not listed in `knownGaps` (`unexpected`)
 * and every gap listed for the screen that is none any more (`fixed`). Tested by audit.selftest.spec.ts,
 * because on a correct app nothing else would notice a kind of finding that is no longer reported.
 */
export function auditFailures(
  screen: string,
  result: Pick<AuditResult, 'unreached' | 'lost' | 'leftDialog' | 'unsettled'>,
  knownGaps: readonly KnownGap[],
): { unexpected: string[]; fixed: string[] } {
  const gaps = knownGaps.filter((gap) => gap.screen === screen).map((gap) => gap.element);
  // A key press that leaves nothing focused is a gap of its own kind (no key works from there), and
  // so are one that moves the focus out of a dialog or overlay that stays open and a focus that does not
  // stay where closing an overlay put it.
  const found = [
    ...result.unreached.map(describeItem),
    ...result.lost.map((press) => `focus lost: ${press}`),
    ...result.leftDialog.map((press) => `focus left the open dialog: ${press}`),
    ...result.unsettled.map((close) => `focus did not settle on "${screen}": ${close}`),
  ];
  return {
    unexpected: found.filter((entry) => !gaps.includes(entry)),
    fixed: gaps.filter((gap) => !found.includes(gap)),
  };
}
