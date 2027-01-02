import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { KEY, pressAsDrawn } from '../../test/keys';
import { ShellBackContext, useContentBack, type ContentBack } from './ShellBack';

it('gives Back to a panel of the content from the moment the panel is drawn', async () => {
  let content: ContentBack | null = null;
  const register = (handler: ContentBack | null) => void (content = handler);
  let open = () => undefined as void;
  function Content() {
    const [panel, setPanel] = useState(false);
    open = () => setPanel(true);
    useContentBack(() => panel);
    return panel ? <p>panel</p> : null;
  }
  render(
    <ShellBackContext value={register}>
      <Content />
    </ShellBackContext>,
  );
  const taken: (boolean | undefined)[] = [];
  const onKeyDown = () => void taken.push(content?.());
  window.addEventListener('keydown', onKeyDown);
  await pressAsDrawn(KEY.back, open, () => screen.queryByText('panel') !== null);
  window.removeEventListener('keydown', onKeyDown);
  expect(taken).toEqual([true]);
});
