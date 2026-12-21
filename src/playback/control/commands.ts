// What each control command does: the protocol's names mapped onto the actions the player offers.
// A command that cannot be done rejects (the channel answers `rejected` with the error's message).
import type { ControlCommand } from './protocol';

/** A notice the player shows over the picture for a few seconds. */
export interface ServerNotice {
  /** Counts up, so a second notice of the same kind still replaces the first and restarts its time. */
  id: number;
  tone: 'info' | 'warning';
  kind: 'message' | 'restarting' | 'shuttingDown';
  /** The server's own words; null = the screen's text for the kind. */
  title: string | null;
  message: string | null;
}

/** How an administrator's stop or terminate looks to the viewer. */
export interface ServerEnding {
  admin: boolean;
  title: string | null;
  message: string | null;
}

export interface CommandActions {
  notice(notice: Omit<ServerNotice, 'id'>): void;
  pause(): void;
  unpause(): Promise<void>;
  playPause(): Promise<void>;
  /** Source seconds, absolute. */
  seek(seconds: number): Promise<void>;
  /** Runs the normal stop sequence and shows what the viewer is to see; resolves when it is done. */
  end(ending: ServerEnding): Promise<void>;
}

/** The error message of a rejected command is its code. */
export class CommandRejected extends Error {}

/** Blank counts as absent. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

const SEEK_FIELDS = ['position', 'position_seconds', 'seconds'];

function seekPosition(payload: Record<string, unknown>): number | null {
  for (const field of SEEK_FIELDS) {
    const value = payload[field];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

export async function runCommand(command: ControlCommand, actions: CommandActions): Promise<void> {
  const { payload } = command;
  switch (command.name) {
    case 'display_message':
      actions.notice({
        tone: 'info',
        kind: 'message',
        title: text(payload.title),
        message: text(payload.message),
      });
      return;
    case 'server_restarting':
    case 'server_shutting_down':
      actions.notice({
        tone: 'warning',
        kind: command.name === 'server_restarting' ? 'restarting' : 'shuttingDown',
        title: text(payload.title),
        message: text(payload.message),
      });
      return;
    case 'pause':
      actions.pause();
      return;
    case 'unpause':
      await actions.unpause();
      return;
    case 'play_pause':
      await actions.playPause();
      return;
    case 'seek': {
      const seconds = seekPosition(payload);
      if (seconds === null) throw new CommandRejected('missing_seek_position');
      await actions.seek(seconds);
      return;
    }
    case 'stop':
    case 'terminate':
      await actions.end({
        admin: command.issuedBy === 'admin',
        title: text(payload.title),
        message: text(payload.message) ?? (command.reason || null),
      });
      return;
    case 'plan_invalidated':
      throw new CommandRejected('plan_invalidation_unsupported');
    case 'set_volume':
    case 'play_media':
    case 'set_audio_track':
    case 'set_subtitle_track':
      throw new CommandRejected('unsupported');
  }
}
