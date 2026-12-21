import { describe, expect, it, vi } from 'vitest';
import { CommandRejected, runCommand, type CommandActions } from './commands';
import type { CommandName, ControlCommand } from './protocol';

function actions(overrides: Partial<CommandActions> = {}) {
  const made: CommandActions = {
    notice: vi.fn(),
    pause: vi.fn(),
    unpause: vi.fn(() => Promise.resolve()),
    playPause: vi.fn(() => Promise.resolve()),
    seek: vi.fn(() => Promise.resolve()),
    end: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  return made;
}

const command = (name: CommandName, extra: Partial<ControlCommand> = {}): ControlCommand => ({
  commandId: 'c1',
  name,
  reason: '',
  issuedBy: '',
  payload: {},
  ...extra,
});

describe('notices', () => {
  it('shows a message in the info tone, with its title', async () => {
    const a = actions();
    await runCommand(
      command('display_message', { payload: { title: ' Heads up ', message: 'Dinner' } }),
      a,
    );
    expect(a.notice).toHaveBeenCalledWith({
      tone: 'info',
      kind: 'message',
      title: 'Heads up',
      message: 'Dinner',
    });
  });

  it('counts a blank or missing field as absent', async () => {
    const a = actions();
    await runCommand(command('display_message', { payload: { title: '   ', message: 7 } }), a);
    expect(a.notice).toHaveBeenCalledWith({
      tone: 'info',
      kind: 'message',
      title: null,
      message: null,
    });
  });

  it.each([
    ['server_restarting', 'restarting'],
    ['server_shutting_down', 'shuttingDown'],
  ] as const)('shows %s in the warning tone', async (name, kind) => {
    const a = actions();
    await runCommand(command(name, { payload: { message: 'in 5 minutes' } }), a);
    expect(a.notice).toHaveBeenCalledWith({
      tone: 'warning',
      kind,
      title: null,
      message: 'in 5 minutes',
    });
  });
});

describe('notice titles', () => {
  it.each([
    ['server_restarting', 'restarting'],
    ['server_shutting_down', 'shuttingDown'],
  ] as const)('passes the payload title of %s on, trimmed', async (name, kind) => {
    const a = actions();
    await runCommand(command(name, { payload: { title: '  Maintenance  ' } }), a);
    expect(a.notice).toHaveBeenCalledWith({
      tone: 'warning',
      kind,
      title: 'Maintenance',
      message: null,
    });
  });
});

describe('playback commands', () => {
  it('pauses, unpauses and toggles', async () => {
    const a = actions();
    await runCommand(command('pause'), a);
    await runCommand(command('unpause'), a);
    await runCommand(command('play_pause'), a);
    expect(a.pause).toHaveBeenCalledTimes(1);
    expect(a.unpause).toHaveBeenCalledTimes(1);
    expect(a.playPause).toHaveBeenCalledTimes(1);
  });

  it('passes an action refusal on', async () => {
    const a = actions({ unpause: () => Promise.reject(new Error('NotAllowedError')) });
    await expect(runCommand(command('unpause'), a)).rejects.toThrow('NotAllowedError');
  });

  it.each(['position', 'position_seconds', 'seconds'])('seeks to the %s field', async (field) => {
    const a = actions();
    await runCommand(command('seek', { payload: { [field]: 125.5 } }), a);
    expect(a.seek).toHaveBeenCalledWith(125.5);
  });

  it('takes the first finite number among the fields, in order', async () => {
    const a = actions();
    await runCommand(
      command('seek', { payload: { position: 'x', position_seconds: Infinity, seconds: 9 } }),
      a,
    );
    expect(a.seek).toHaveBeenCalledWith(9);
    await runCommand(command('seek', { payload: { position: 1, seconds: 9 } }), a);
    expect(a.seek).toHaveBeenLastCalledWith(1);
    await runCommand(command('seek', { payload: { position: 0 } }), a);
    expect(a.seek).toHaveBeenLastCalledWith(0);
  });

  it('rejects a seek without a position', async () => {
    const a = actions();
    const result = runCommand(command('seek', { payload: { position: 'soon' } }), a);
    await expect(result).rejects.toThrow(new CommandRejected('missing_seek_position'));
    expect(a.seek).not.toHaveBeenCalled();
  });
});

describe('ending commands', () => {
  it('ends with the payload message and title, as an administrator', async () => {
    const a = actions();
    await runCommand(
      command('stop', {
        issuedBy: 'admin',
        reason: 'ignored',
        payload: { title: 'Bye', message: 'Maintenance' },
      }),
      a,
    );
    expect(a.end).toHaveBeenCalledWith({ admin: true, title: 'Bye', message: 'Maintenance' });
  });

  it('falls back to the trimmed reason for the message', async () => {
    const a = actions();
    await runCommand(command('terminate', { reason: 'quota' }), a);
    expect(a.end).toHaveBeenCalledWith({ admin: false, title: null, message: 'quota' });
  });

  it('has no message when there is neither a payload message nor a reason', async () => {
    const a = actions();
    await runCommand(command('stop', { payload: { message: '  ' } }), a);
    expect(a.end).toHaveBeenCalledWith({ admin: false, title: null, message: null });
  });

  it('does not take another sender kind for an administrator', async () => {
    const a = actions();
    await runCommand(command('stop', { issuedBy: 'system' }), a);
    expect(a.end).toHaveBeenCalledWith(expect.objectContaining({ admin: false }));
  });
});

describe('commands without an action', () => {
  it.each(['set_volume', 'play_media', 'set_audio_track', 'set_subtitle_track'] as const)(
    'rejects %s as unsupported',
    async (name) => {
      await expect(runCommand(command(name), actions())).rejects.toThrow(
        new CommandRejected('unsupported'),
      );
    },
  );

  it('rejects plan_invalidated with its own code', async () => {
    await expect(runCommand(command('plan_invalidated'), actions())).rejects.toThrow(
      new CommandRejected('plan_invalidation_unsupported'),
    );
  });
});
