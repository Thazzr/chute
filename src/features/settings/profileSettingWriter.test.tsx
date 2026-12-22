import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Session } from '../../api/session';
import { account } from '../../test/apiFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettingWrites, serveSettings } from '../../test/settingsFixtures';
import { useProfileSettingWriter } from './profileSettingWriter';
import type { ProfileSettingKey } from './profileSettings';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const session = () => {
  const signedIn = new Session(memoryStorage());
  signedIn.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  return signedIn;
};

function Probe({ settingKey, next }: { settingKey: ProfileSettingKey; next: number | string }) {
  const writer = useProfileSettingWriter(settingKey);
  // What the last save or reset resolved to.
  const [result, setResult] = useState('none');
  const report = (written: Promise<boolean>) => void written.then((ok) => setResult(String(ok)));
  return (
    <div>
      <p data-testid="result">{result}</p>
      <p data-testid="value">{String(writer.value)}</p>
      <p data-testid="known">{String(writer.known)}</p>
      <p data-testid="saving">{String(writer.saving)}</p>
      <p data-testid="failed">{String(writer.failed)}</p>
      {/* The probe hands any value to the writer; the settings type is checked where rows use it. */}
      <button onClick={() => report(writer.save(next as never))}>save</button>
      <button onClick={() => report(writer.reset())}>reset</button>
    </div>
  );
}

function open(
  settingKey: ProfileSettingKey,
  next: number | string,
  serve: Parameters<typeof serveSettings>[1] = {},
) {
  const stored: Record<string, unknown> = { ...serve.values };
  serveSettings(server, { ...serve, values: stored });
  const writes = serveSettingWrites(server, stored);
  renderWithSilo(<Probe settingKey={settingKey} next={next} />, { session: session() });
  return { writes, stored };
}

const text = (id: string) => screen.getByTestId(id).textContent;

describe('useProfileSettingWriter', () => {
  it('reports the effective value and that the server knows the key', async () => {
    open('playback.intro_skip_mode', 'always', {
      values: { 'playback.intro_skip_mode': 'never' },
      sources: { 'playback.intro_skip_mode': 'profile_device' },
    });
    await waitFor(() => expect(text('value')).toBe('never'));
    expect(text('known')).toBe('true');
  });

  it('saves at the profile scope and shows the value the server answered', async () => {
    const { writes } = open('playback.intro_skip_mode', 'always');
    await waitFor(() => expect(text('known')).toBe('true'));
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('value')).toBe('always'));
    expect(writes.puts).toEqual([
      { key: 'playback.intro_skip_mode', scope: 'profile', value: 'always' },
    ]);
    expect(writes.deletes).toEqual([]);
    expect(text('failed')).toBe('false');
  });

  it('drops this TV’s own value after a save when it was the effective one', async () => {
    const { writes } = open('playback.intro_skip_mode', 'always', {
      values: { 'playback.intro_skip_mode': 'never' },
      sources: { 'playback.intro_skip_mode': 'profile_device' },
    });
    await waitFor(() => expect(text('value')).toBe('never'));
    fireEvent.click(screen.getByText('save'));
    await waitFor(() =>
      expect(writes.deletes).toEqual([
        { key: 'playback.intro_skip_mode', scope: 'profile_device' },
      ]),
    );
    await waitFor(() => expect(text('saving')).toBe('false'));
  });

  it('takes a 404 on that delete as done', async () => {
    const { writes } = open('playback.intro_skip_mode', 'always', {
      values: { 'playback.intro_skip_mode': 'never' },
      sources: { 'playback.intro_skip_mode': 'profile_device' },
    });
    writes.deleteStatus = 404;
    await waitFor(() => expect(text('value')).toBe('never'));
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(writes.deletes).toHaveLength(1));
    await waitFor(() => expect(text('saving')).toBe('false'));
    expect(text('failed')).toBe('false');
  });

  it('never deletes at the device for a key that has no device scope', async () => {
    const { writes } = open('player.video_skip_back_seconds', 45, {
      values: { 'player.video_skip_back_seconds': 15 },
      sources: { 'player.video_skip_back_seconds': 'profile_device' },
    });
    await waitFor(() => expect(text('value')).toBe('15'));
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('value')).toBe('45'));
    expect(writes.deletes).toEqual([]);
  });

  it('runs one write at a time: a second one while the first runs is ignored', async () => {
    let release: () => void = () => undefined;
    const { writes } = open('playback.intro_skip_mode', 'always');
    writes.putGate = new Promise<void>((resolve) => (release = resolve));
    await waitFor(() => expect(text('known')).toBe('true'));
    fireEvent.click(screen.getByText('save'));
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('saving')).toBe('true'));
    fireEvent.click(screen.getByText('save'));
    fireEvent.click(screen.getByText('reset'));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(writes.puts).toHaveLength(1);
    expect(writes.deletes).toEqual([]);
    release();
    await waitFor(() => expect(text('saving')).toBe('false'));
    // Free again: the next write goes out.
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(writes.puts).toHaveLength(2));
  });

  it('resolves a save and a reset to whether the write went through', async () => {
    const { writes } = open('playback.intro_skip_mode', 'always');
    await waitFor(() => expect(text('known')).toBe('true'));
    writes.putStatus = 500;
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('result')).toBe('false'));
    writes.putStatus = 200;
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('result')).toBe('true'));
    writes.deleteStatus = 500;
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(text('result')).toBe('false'));
    writes.deleteStatus = 204;
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(text('result')).toBe('true'));
  });

  it('resolves a save that was ignored because another write runs to false', async () => {
    let release: () => void = () => undefined;
    const { writes } = open('playback.intro_skip_mode', 'always');
    writes.putGate = new Promise<void>((resolve) => (release = resolve));
    await waitFor(() => expect(text('known')).toBe('true'));
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('saving')).toBe('true'));
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(text('result')).toBe('false'));
    release();
    await waitFor(() => expect(text('result')).toBe('true'));
  });

  it('keeps the value and reports a failed write until a later one succeeds', async () => {
    const { writes } = open('playback.intro_skip_mode', 'always');
    writes.putStatus = 500;
    await waitFor(() => expect(text('known')).toBe('true'));
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('failed')).toBe('true'));
    expect(text('value')).toBe('ask');
    expect(text('saving')).toBe('false');
    writes.putStatus = 200;
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(text('failed')).toBe('false'));
    await waitFor(() => expect(text('value')).toBe('always'));
  });

  it('reset removes the value at the profile and then at this TV', async () => {
    const { writes } = open('playback.intro_skip_mode', 'always', {
      values: { 'playback.intro_skip_mode': 'never' },
    });
    await waitFor(() => expect(text('value')).toBe('never'));
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(text('value')).toBe('ask'));
    expect(writes.deletes).toEqual([
      { key: 'playback.intro_skip_mode', scope: 'profile' },
      { key: 'playback.intro_skip_mode', scope: 'profile_device' },
    ]);
    expect(writes.puts).toEqual([]);
  });

  it('reset of a profile-only key sends the one delete, and takes a 404 as done', async () => {
    const { writes } = open('player.video_skip_back_seconds', 45);
    writes.deleteStatus = 404;
    await waitFor(() => expect(text('known')).toBe('true'));
    fireEvent.click(screen.getByText('reset'));
    await waitFor(() => expect(writes.deletes).toHaveLength(1));
    await waitFor(() => expect(text('saving')).toBe('false'));
    expect(writes.deletes).toEqual([{ key: 'player.video_skip_back_seconds', scope: 'profile' }]);
    expect(text('failed')).toBe('false');
  });

  it('does not know a key the server’s contract lacks', async () => {
    open('playback.buffering_quality_mode', 'ask', { manifestRevision: 10 });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(text('known')).toBe('false');
  });
});
