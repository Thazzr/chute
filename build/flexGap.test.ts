import postcss from 'postcss';
import { expect, it } from 'vitest';
import { flexGap } from './flexGap';

function transform(properties: string) {
  return postcss([flexGap]).process(`.sample { gap: 6px 13px; ${properties} }`, {
    from: undefined,
  }).root;
}

it.each([
  ['display: flex', '* + *', { 'margin-left': '13px' }],
  ['flex-direction: column', ':not(:last-child)', { 'margin-bottom': '6px' }],
  ['flex-wrap: wrap', '*', { 'margin-top': '6px', 'margin-left': '13px' }],
  ['--flex-gap: after svg', 'svg', { 'margin-right': '13px' }],
  ['--flex-gap: before .item', '.item', { 'margin-left': '13px' }],
  ['--flex-gap: column', ':not(:last-child)', { 'margin-bottom': '6px' }],
  ['flex-direction: column; --flex-gap: column .title', '.title', { 'margin-bottom': '6px' }],
  [
    'flex-wrap: wrap; --flex-gap: wrap ul > li',
    'ul > li',
    { 'margin-top': '6px', 'margin-left': '13px' },
  ],
  [
    'flex-wrap: wrap; margin: 20px 0 10px; --flex-gap: wrap-bottom',
    '*',
    { 'margin-bottom': '6px', 'margin-left': '13px' },
  ],
] as const)('spaces the intended children for %s', (properties, child, expected) => {
  const root = transform(properties);
  const target = `:root.no-flex-gap body .sample > ${child}`;
  const margins: Record<string, string> = {};
  root.walkDecls(/^margin-/, ({ parent, prop, value }) => {
    if (parent?.type === 'rule' && parent.selectors.includes(target)) margins[prop] = value;
  });
  expect.soft(margins).toEqual(expected);
  root.walkDecls('--flex-gap', () => expect.fail('Build directive leaked into CSS'));
});

it.each(['sideways', 'after svg, .other'])('rejects an invalid spacing directive: %s', (value) => {
  expect(() => transform(`--flex-gap: ${value}`)).toThrow(/--flex-gap/);
});
