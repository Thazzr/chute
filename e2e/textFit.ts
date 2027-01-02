import type { Page } from '@playwright/test';

/**
 * The faults of the text on the screen now, each as one line: text cut off by a box, text that runs
 * out of its own box, and two texts drawn over each other. An ellipsis is no fault, except in the word
 * in the corner of a card and in the line that says when an episode airs, and neither is what a scrolling
 * area cuts at its edge. Then those of the
 * rows and grids, which are placed by arithmetic and not by the text: a card that hangs out of its row,
 * grid rows that close up, and a page that scrolls to somewhere else than the start of what has the
 * focus. Last the badges on the pictures: each is whole or not there, and nothing lies over it.
 */
export const textFaults = (page: Page) =>
  page.locator('body').evaluate((body) => {
    const document = body.ownerDocument;
    const { getComputedStyle, innerWidth, innerHeight } = document.defaultView!;
    type Element = typeof body;
    interface Box {
      left: number;
      top: number;
      right: number;
      bottom: number;
    }
    interface Line extends Box {
      el: Element;
      name: string;
    }
    /** What moves its content: what lies past its edge is reached by scrolling. */
    const SCROLLS =
      '[data-transform-scrolled], .row-strip, .grid-viewport, .dialog-choice-list, .lib-panel-list, .subtitle-search-results, .screen, .party-suggestions, .party-menu';
    const OVERLAY = '[role="dialog"], [data-focus-trap]';
    const faults: string[] = [];
    const lines: Line[] = [];
    const cut = (a: Box, b: Box): Box => ({
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    });
    const drawn = (el: Element) => {
      for (let at: Element | null = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.visibility === 'hidden' || Number(style.opacity) < 0.1) return false;
      }
      return true;
    };

    const texts = document.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const el = node.parentElement!;
      // A badge is checked as a whole, below.
      if (
        !node.nodeValue!.trim() ||
        el.closest('.visually-hidden, .badge-stack, script, style') ||
        !drawn(el)
      )
        continue;
      const name = `"${node.nodeValue!.trim().slice(0, 40)}" (${el.className || el.tagName})`;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        // From the top of the capitals to the baseline, without the font's space around them.
        const spare = rect.height * 0.2;
        const line = {
          ...rect.toJSON(),
          top: rect.top + spare,
          bottom: rect.bottom - spare,
        } as Box;
        let seen: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        let inScroller = false;
        for (let at: Element | null = el; at; at = at.parentElement) {
          const style = getComputedStyle(at);
          if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
          const box = at.getBoundingClientRect();
          // A line past the last one that is shown (an ellipsis stands for it).
          if (line.top >= seen.bottom || line.bottom <= seen.top) break;
          seen = cut(seen, box);
          inScroller = inScroller || at.matches(SCROLLS);
          if (inScroller) continue;
          if (style.textOverflow === 'ellipsis' && !at.matches('.card-pill-corner, .gap-line'))
            line.right = Math.min(line.right, box.right);
          if (line.top < box.bottom - 1 && line.bottom > box.bottom + 1)
            faults.push(`${name} is cut at the bottom of ${at.className}`);
          if (line.bottom > box.top + 1 && line.top < box.top - 1)
            faults.push(`${name} is cut at the top of ${at.className}`);
          if (line.left < box.right && line.right > box.right + 1)
            faults.push(`${name} is cut at the right of ${at.className}`);
        }
        const own = el.getBoundingClientRect();
        const shown = cut(line, seen);
        if (shown.right - shown.left < 4 || shown.bottom - shown.top < 4) continue;
        if (getComputedStyle(el).overflowX === 'visible' && own.width > 0) {
          const control = el.closest('button, [role="radio"], [role="tab"]') ?? el;
          const around = control.getBoundingClientRect();
          if (line.right > around.right + 1 || line.left < around.left - 1)
            faults.push(`${name} runs out of ${control.className}`);
        }
        lines.push({ ...shown, el, name });
      }
    }
    lines.forEach((a, index) => {
      for (const b of lines.slice(index + 1)) {
        // An ellipsis gives one line two boxes, and an overlay is meant to cover the page.
        if (a.el === b.el || a.el.closest(OVERLAY) !== b.el.closest(OVERLAY)) continue;
        const both = cut(a, b);
        if (both.right - both.left > 3 && both.bottom - both.top > 3)
          faults.push(`${a.name} lies over ${b.name}`);
      }
    });

    const still = document.querySelector('.player-end-still');
    if (still && still.getBoundingClientRect().height < 100)
      faults.push('no room is left for the picture of player-end');
    // The rows start where the head of the page ends, whatever stands in it.
    for (const head of body.querySelectorAll<Element>('.for-you-head, .calendar-head')) {
      const end = head.getBoundingClientRect().bottom;
      for (const part of head.querySelectorAll('*'))
        if (part.getBoundingClientRect().bottom > end + 1)
          faults.push(`${head.className} is lower than its content`);
    }

    const boxes = (selector: string, within: Element = body) =>
      [...within.querySelectorAll<Element>(selector)].map((el) => el.getBoundingClientRect());
    // The end screen's columns end where the right one does, at the safe area's edge, and what is too
    // high or wide grows out of them. The heading grows up from the right one, to the edge above.
    const [column] = boxes('.player-end-column');
    const parts = '.player-end-column > :not(.player-end-next), .player-end-row .card-caption';
    if (
      column &&
      boxes(parts).some(
        ({ top, bottom }) => top < innerHeight - column.bottom - 1 || bottom > column.bottom + 1,
      )
    )
      faults.push('the content is higher than the columns of player-end');
    if (
      column &&
      boxes('.player-end-column button:not(.card)').some(({ right }) => right > column.right + 20)
    )
      faults.push('the buttons are wider than the column of player-end');
    // Watch Tonight's pages do not scroll: what lies past the window's edge is never seen.
    if (
      boxes('.suggestion > *, .mood > *').some(({ top, bottom }) => top < 0 || bottom > innerHeight)
    )
      faults.push('the page is higher than the window');
    for (const icon of body.querySelectorAll<Element>('.btn svg')) {
      const { width, height } = icon.getBoundingClientRect();
      if (width > 0 && height < Number(icon.getAttribute('height')) - 1)
        faults.push(`an icon is squeezed in ${icon.closest('.btn')!.className}`);
    }
    for (const track of body.querySelectorAll<Element>('.row-track')) {
      const end = track.getBoundingClientRect().bottom;
      if (boxes('.card-caption', track).some((caption) => caption.bottom > end + 1))
        faults.push('a card hangs out of its row');
    }
    for (const grid of body.querySelectorAll<Element>('.grid-track')) {
      // The space under a caption in standard text (EPISODE_ROW_GAP, GRID_ROW_GAP).
      const space = grid.querySelector('.card-episode') ? 40 : 57;
      const viewport = grid.closest('.grid-viewport')!.getBoundingClientRect();
      const arts = boxes('.grid-slot', grid).map((slot) => slot.top);
      for (const caption of boxes('.card-caption', grid)) {
        const next = Math.min(...arts.filter((top) => top > caption.top));
        if (next - caption.bottom < space - 1) faults.push('the rows of a grid close up');
        // A grid that ends above the window's edge is as tall as its rows.
        const { bottom } = viewport;
        if (bottom < innerHeight - 1 && caption.top < bottom && caption.bottom > bottom + 1)
          faults.push('a grid is lower than its rows');
      }
    }
    const meet = (a: Box, b: Box) => {
      const both = cut(a, b);
      return both.right - both.left > 1 && both.bottom - both.top > 1;
    };
    for (const art of body.querySelectorAll<Element>('.card-art')) {
      const pills = boxes('.card-pill', art);
      if (pills.some((pill, index) => pills.slice(index + 1).some((other) => meet(pill, other))))
        faults.push('the pills of a card lie over each other');
    }
    for (const layer of body.querySelectorAll<Element>('.card-badges')) {
      const art = layer.closest('.card-art')!;
      const taken = boxes('.card-progress, .watch-status, .card-pill', art);
      const badges = [...layer.querySelectorAll<Element>('.badge')];
      let shown = 0;
      for (const badge of badges) {
        const name = `the badge "${badge.textContent}"`;
        const box = badge.getBoundingClientRect();
        const stack = badge.parentElement!;
        const picture = art.getBoundingClientRect();
        const clip =
          getComputedStyle(stack).overflowY === 'visible'
            ? picture
            : cut(picture, stack.getBoundingClientRect());
        const seen = cut(box, clip);
        // Left out, because the picture has no room for it.
        if (seen.right - seen.left < 1 || seen.bottom - seen.top < 1) continue;
        shown += 1;
        if (seen.right - seen.left < box.width - 1 || seen.bottom - seen.top < box.height - 1)
          faults.push(`${name} is cut`);
        if (taken.some((other) => meet(box, other)))
          faults.push(`${name} touches another badge or mark`);
        taken.push(box);
      }
      if (badges.length > 0 && shown === 0) faults.push('a card shows none of its badges');
    }
    const focus = document.activeElement;
    const block = focus?.closest('.search-page')
      ? focus.closest('.grid-viewport') && document.querySelector('.search-count')
      : focus?.closest(
          '.home-rows .row-section, .library-rows .row-section, .calendar-rows .row-section',
        );
    const area = block?.closest('.home-rows, .library-rows, .calendar, .search-scroll');
    if (block && area) {
      const off = block.getBoundingClientRect().top - area.getBoundingClientRect().top;
      if (Math.abs(off) > 1)
        faults.push(`the page stands ${Math.round(off)} px off its focused row`);
    }
    return [...new Set(faults)];
  });
