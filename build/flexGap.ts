import { list, type Plugin } from 'postcss';

// Anonymous text can't carry a margin. Space its icon instead, and keep the subtitle
// control's left margin free for its own wrapping layout.
const spaceAfter: Record<string, string> = {
  '.loading': '.spinner',
  '.dialog-choice-note': '.spinner',
  '.hero-btn': 'svg',
  '.episode-now': '.episode-now-dot',
  '.subtitle-reset': 'svg',
  '.player-end-play': 'svg',
  '.osk-key': 'svg',
  '.subtitle-row': '.subtitle-row-label',
};

// An absolute fill can precede the first item; the switch starts with bare text.
const spaceBefore: Record<string, string> = {
  '.player-skip': '.player-skip-icon',
  '.detail-play': '.detail-play-label',
  '.player-end-switch': '.player-end-switch-track',
};

export const flexGap: Plugin = {
  postcssPlugin: 'flex-gap',
  Once(root) {
    root.walkDecls('gap', (gap) => {
      const rule = gap.parent;
      if (rule?.type !== 'rule') return;
      const props: Record<string, string> = {};
      for (const node of rule.nodes) {
        if (node.type === 'decl') props[node.prop] = node.value;
      }
      // Modifiers and media queries often set only gap. Grids declare their display locally.
      if (props.display?.endsWith('grid')) return;
      const parts = list.space(gap.value);
      const row = parts[0]!;
      const column = parts[1] ?? row;
      // Vite needs the source file on each declaration when it processes asset URLs.
      const emit = (selector: string, declarations: Record<string, string>) => {
        const fallback = rule.cloneAfter({ selector, nodes: [] });
        for (const [prop, value] of Object.entries(declarations)) {
          fallback.append(gap.clone({ prop, value }));
        }
      };
      for (const selector of rule.selectors) {
        // Stay in the original scope and outrank button margin resets, including in portals.
        const target = `:root.no-flex-gap body ${selector}`;
        if (props['flex-wrap'] === 'wrap') {
          // Every line needs the same inset. Give it back on the container so the last
          // item still fits and the measured bottom of the detail block stays accurate.
          const items = selector === '.detail-chiprow' ? 'ul > li' : '*';
          // The picker's top margin collapses with the heading, so compensate below it.
          const picker = selector === '.profile-grid';
          const edge = picker ? 'bottom' : 'top';
          const margin = picker ? list.space(props.margin!)[2] : props['margin-top'];
          const max = props['max-width'];
          emit(target, {
            'margin-left': `calc(0px - ${column})`,
            [`margin-${edge}`]: `calc(${margin ?? '0px'} - ${row})`,
            ...(max ? { 'max-width': `calc(${max} + ${column})` } : {}),
          });
          emit(`${target} > ${items}`, { 'margin-left': column, [`margin-${edge}`]: row });
        } else if (props['flex-direction'] === 'column' || selector.startsWith('.badge-stack-')) {
          // Leave extra top margins intact. The buffering countdown is an absolute last child.
          const item =
            selector === '.player-buffering' ? '.player-buffering-title' : ':not(:last-child)';
          emit(`${target} > ${item}`, { 'margin-bottom': row });
        } else if (spaceAfter[selector]) {
          emit(`${target} > ${spaceAfter[selector]}`, { 'margin-right': column });
        } else {
          emit(`${target} > ${spaceBefore[selector] ?? '* + *'}`, { 'margin-left': column });
        }
      }
    });
  },
};
