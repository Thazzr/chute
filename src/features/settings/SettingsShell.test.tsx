import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Focusable, setFocus } from '../../app/nav';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { SettingsShell, type SettingsSectionData } from './SettingsShell';

/** The keys of the rows the right pane has drawn, once per render: only the pane reads a heading. */
const drawn: string[] = [];
const row = (key: string) => ({
  focusKey: key,
  get heading() {
    drawn.push(key);
    return undefined;
  },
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
 * A shell with a control of its own beside it. `drop` removes the section with that id (null: none); with
 * `late` set, that section is not there at first and `arrive` adds it.
 */
let drop: (id: string | null) => void = () => undefined;
let arrive: () => void = () => undefined;
function Harness({
  late,
  onLeave = () => undefined,
  onShown = () => undefined,
}: {
  late?: string;
  onLeave?: () => void;
  onShown?: (id: string) => void;
}) {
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
        onLeave={onLeave}
        onShown={onShown}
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
    .filter((button) => button.getAttribute('aria-current') === 'page')
    .map((button) => button.textContent);

/** Opens the shell and selects a section with the keys; the focus is on its entry. */
async function openOn(name: string) {
  renderWithSilo(<Harness />, { cardPrefs: false });
  await waitFor(() => expect(entry('Playback')).toHaveFocus());
  while (document.activeElement !== entry(name)) await pressKey(KEY.down);
  await pressKey(KEY.enter);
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

  it('leaves the focus on another entry of the list, and shows the first section', async () => {
    await openOn('Language & Subtitles');
    await pressKey(KEY.down);
    await waitFor(() => expect(entry('This TV')).toHaveFocus());
    await act(async () => drop('language'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(entry('This TV')).toHaveFocus();
    expect(marked()).toEqual(['Playback']);
  });

  it('does not come back on show by itself when the section returns', async () => {
    await openOn('Language & Subtitles');
    await act(async () => drop('language'));
    await act(async () => drop(null));
    expect(entry('Language & Subtitles')).toBeInTheDocument();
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

describe('SettingsShell, the section on show', () => {
  it('tells which section is shown: the first at the start, then the one OK selects, none the focus passes', async () => {
    const onShown = vi.fn();
    renderWithSilo(<Harness onShown={onShown} />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    expect(onShown.mock.calls).toEqual([['playback']]);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await waitFor(() => expect(entry('This TV')).toHaveFocus());
    expect(onShown.mock.calls).toEqual([['playback']]);
    await pressKey(KEY.enter);
    expect(onShown.mock.calls).toEqual([['playback'], ['tv']]);
  });

  it('draws no row while a held Down runs from the first section to the last', async () => {
    renderWithSilo(<Harness />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    expect(drawn).toContain('a1');
    drawn.length = 0;
    for (let i = 0; i < 12 && document.activeElement !== entry('This TV'); i += 1) {
      await act(async () => {
        fireEvent.keyDown(window, { keyCode: KEY.down, repeat: i > 0 });
        // Slower than the pace of held keys, so that every repeat may move.
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
    }
    fireEvent.keyUp(window, { keyCode: KEY.down });
    expect(entry('This TV')).toHaveFocus();
    expect(drawn).toEqual([]);
    await pressKey(KEY.enter);
    expect(new Set(drawn)).toEqual(new Set(['c1']));
  });
});

/** Key events dispatched inside one `act`: React renders only when it ends, like a slow machine. */
const press = (keyCode: number) => void fireEvent.keyDown(window, { keyCode });
/** Lets the navigation service finish what it queued (it decides in promise ticks). */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('SettingsShell, keys that outrun the render', () => {
  it('Back right after Right returns to the section list and does not leave', async () => {
    const onLeave = vi.fn();
    renderWithSilo(<Harness onLeave={onLeave} />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    await act(async () => {
      press(KEY.right);
      await settle();
      expect(entry('a1')).toHaveFocus();
      press(KEY.back);
      await settle();
    });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('Back from the section list leaves', async () => {
    const onLeave = vi.fn();
    renderWithSilo(<Harness onLeave={onLeave} />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    await pressKey(KEY.back);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
