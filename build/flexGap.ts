import { list, type Declaration, type Plugin } from 'postcss';

export const flexGap: Plugin = {
  postcssPlugin: 'flex-gap',
  Once(root) {
    root.walkRules((rule) => {
      const props: Record<string, Declaration> = {};
      for (const node of rule.nodes) {
        if (node.type === 'decl') props[node.prop] = node;
      }
      const gap = props.gap;
      const marker = props['--flex-gap'];
      // Modifiers and media queries often set only gap. Grids declare their display locally.
      if (!gap || props.display?.value.endsWith('grid')) {
        if (marker) throw marker.error('--flex-gap needs a flex gap in the same rule');
        return;
      }
      const wrap = props['flex-wrap']?.value === 'wrap';
      const [mode, ...selectorParts] = list.space(marker?.value ?? '');
      const child = selectorParts.join(' ');
      if (marker) {
        // A selector list would put every selector after the comma outside the fallback scope.
        const valid = wrap
          ? (mode === 'wrap' && child) || (mode === 'wrap-bottom' && !child)
          : mode === 'column' || ((mode === 'before' || mode === 'after') && child);
        if (!valid || child.includes(',')) {
          throw marker.error(`Invalid --flex-gap: ${marker.value}`);
        }
        marker.remove();
      }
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
        if (wrap) {
          // Every line needs the same inset. Give it back on the container so the last
          // item still fits and the measured bottom of the detail block stays accurate.
          const edge = mode === 'wrap-bottom' ? 'bottom' : 'top';
          const [top, , bottom = top] = list.space(props.margin?.value ?? '');
          const margin = props[`margin-${edge}`]?.value ?? (edge === 'bottom' ? bottom : top);
          const max = props['max-width']?.value;
          emit(target, {
            'margin-left': `calc(0px - ${column})`,
            [`margin-${edge}`]: `calc(${margin && margin !== '0' ? margin : '0px'} - ${row})`,
            ...(max ? { 'max-width': `calc(${max} + ${column})` } : {}),
          });
          emit(`${target} > ${child || '*'}`, { 'margin-left': column, [`margin-${edge}`]: row });
        } else if (mode === 'column' || props['flex-direction']?.value === 'column') {
          emit(`${target} > ${child || ':not(:last-child)'}`, { 'margin-bottom': row });
        } else {
          const edge = mode === 'after' ? 'right' : 'left';
          emit(`${target} > ${child || '* + *'}`, { [`margin-${edge}`]: column });
        }
      }
    });
  },
};
