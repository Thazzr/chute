import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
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

describe('SettingsShell, the section on show', () => {
  it('tells which section is shown: the first at the start, then each one the focus reaches', async () => {
    const onShown = vi.fn();
    renderWithSilo(<Harness onShown={onShown} />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    expect(onShown.mock.calls).toEqual([['playback']]);
    await pressKey(KEY.down);
    await waitFor(() => expect(onShown).toHaveBeenLastCalledWith('language'));
    expect(onShown.mock.calls).toEqual([['playback'], ['language']]);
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

  it('OK on an entry whose section is not shown yet enters that section, not the shown one', async () => {
    renderWithSilo(<Harness />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    await act(async () => {
      await setFocus('settings-section-tv');
      expect(marked()).toEqual(['Playback']);
      press(KEY.enter);
    });
    await waitFor(() => expect(entry('c1')).toHaveFocus());
  });

  it('Right on an entry whose section is not shown yet enters that section, not the shown one', async () => {
    renderWithSilo(<Harness />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    await act(async () => {
      await setFocus('settings-section-tv');
      expect(marked()).toEqual(['Playback']);
      press(KEY.right);
      await settle();
      // The shown section's rows are not where Right goes.
      expect(document.activeElement).not.toHaveTextContent('a1');
    });
    await waitFor(() => expect(entry('c1')).toHaveFocus());
  });

  it('a section entered through the pending path does not take the focus again when it is only shown later', async () => {
    renderWithSilo(<Harness />, { cardPrefs: false });
    await waitFor(() => expect(entry('Playback')).toHaveFocus());
    await act(async () => {
      await setFocus('settings-section-tv');
      press(KEY.enter);
    });
    await waitFor(() => expect(entry('c1')).toHaveFocus());
    await pressKey(KEY.back);
    await waitFor(() => expect(entry('This TV')).toHaveFocus());
    await pressKey(KEY.up);
    await waitFor(() => expect(entry('Language & Subtitles')).toHaveFocus());
    await pressKey(KEY.down);
    await waitFor(() => expect(entry('This TV')).toHaveFocus());
    expect(marked()).toEqual(['This TV']);
  });
});
