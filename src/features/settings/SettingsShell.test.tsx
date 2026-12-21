import { act, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Focusable, setFocus } from '../../app/nav';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { SettingsShell, type SettingsSectionData } from './SettingsShell';

const row = (key: string) => ({
  focusKey: key,
  element: (
    <Focusable focusKey={key} className="btn">
      {key}
    </Focusable>
  ),
});

const SECTIONS: SettingsSectionData[] = [
  { id: 'playback', title: 'settings.section.playback', rows: [row('a1')] },
  { id: 'language', title: 'settings.section.language', rows: [row('b1')] },
  { id: 'tv', title: 'settings.section.tv', rows: [row('c1')] },
];

/**
 * A shell with a control of its own beside it. `drop` removes the section with that id; with
 * `late` set, that section is not there at first and `arrive` adds it.
 */
let drop: (id: string) => void = () => undefined;
let arrive: () => void = () => undefined;
function Harness({ late }: { late?: string }) {
  const [gone, setGone] = useState<string | null>(null);
  const [arrived, setArrived] = useState(late === undefined);
  useEffect(() => {
    drop = setGone;
    arrive = () => setArrived(true);
  }, []);
  return (
    <>
      <SettingsShell
        sections={SECTIONS.filter(
          (section) => section.id !== gone && (arrived || section.id !== late),
        )}
      />
      <Focusable focusKey="outside" className="btn">
        Outside
      </Focusable>
    </>
  );
}

const entry = (name: string) => screen.getByRole('button', { name });
const marked = () =>
  screen
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-current') === 'true')
    .map((button) => button.textContent);

async function openOn(name: string) {
  renderWithSilo(<Harness />, { cardPrefs: false });
  await waitFor(() => expect(entry('Playback')).toHaveFocus());
  while (document.activeElement !== entry(name)) await pressKey(KEY.down);
}

describe('SettingsShell, a shown section that vanishes', () => {
  it('moves the focus from its list entry to the first section', async () => {
    await openOn('Language & Subtitles');
    await act(async () => drop('language'));
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    expect(marked()).toEqual(['Playback']);
  });

  it('moves the focus from its rows to the first section', async () => {
    await openOn('Language & Subtitles');
    await pressKey(KEY.right);
    await waitFor(() => expect(screen.getByRole('button', { name: 'b1' })).toHaveFocus());
    await act(async () => drop('language'));
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
  });

  it('leaves the focus where it is when it was outside the shell, and shows the first section, not the last', async () => {
    await openOn('Language & Subtitles');
    await act(async () => void setFocus('outside'));
    await waitFor(() => expect(entry('Outside')).toHaveFocus());
    await act(async () => drop('language'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(entry('Outside')).toHaveFocus();
    expect(marked()).toEqual(['Playback']);
    expect(screen.getByRole('button', { name: 'a1' })).toBeInTheDocument();
  });
});

describe('SettingsShell opening', () => {
  it('opens with the focus on the first section, and a section that arrives later does not take it', async () => {
    renderWithSilo(<Harness late="playback" />, { cardPrefs: false });
    await waitFor(() => expect(entry('Language & Subtitles')).toHaveFocus());
    await act(async () => arrive());
    await screen.findByRole('button', { name: 'Playback' });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(entry('Language & Subtitles')).toHaveFocus();
    expect(marked()).toEqual(['Language & Subtitles']);
  });
});
