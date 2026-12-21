// Silo's playback control channel (`silo.playback-control.v2`): the frames, the socket address and
// the ticket check. Pure functions; the channel that drives a socket is in ControlChannel.ts.

export const CONTROL_PROTOCOL = 'silo.playback-control.v2';
const TICKET_PROTOCOL_PREFIX = 'silo.ticket.';

/** The commands this client acts on; the hello announces exactly these. */
export const HANDLED_COMMANDS = [
  'pause',
  'unpause',
  'play_pause',
  'seek',
  'stop',
  'terminate',
  'display_message',
  'server_restarting',
  'server_shutting_down',
] as const;

/** The commands that are not acted on here are still answered (rejected), never ignored. */
const UNHANDLED_COMMANDS = [
  'set_volume',
  'plan_invalidated',
  'play_media',
  'set_audio_track',
  'set_subtitle_track',
] as const;

export type HandledCommand = (typeof HANDLED_COMMANDS)[number];
export type UnhandledCommand = (typeof UNHANDLED_COMMANDS)[number];
export type CommandName = HandledCommand | UnhandledCommand;

// Typed wide on purpose: a frame's name is unknown data until this list has accepted it.
const KNOWN_COMMANDS: readonly unknown[] = [...HANDLED_COMMANDS, ...UNHANDLED_COMMANDS];

export interface ControlCommand {
  commandId: string;
  name: CommandName;
  /** The top-level `reason`, trimmed; empty when absent. */
  reason: string;
  /** `issued_by.kind`; empty when absent. */
  issuedBy: string;
  payload: Record<string, unknown>;
}

export interface ClientIdentity {
  name: string;
  version: string;
}

export type CommandOutcome = { status: 'completed' } | { status: 'rejected'; error: string };

const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A mint answer is usable only when it names this protocol and carries a well-formed ticket. */
export function isUsableTicket(answer: { ticket: string; protocol: string }): boolean {
  return answer.protocol === CONTROL_PROTOCOL && TICKET_PATTERN.test(answer.ticket);
}

/** The socket address: the server's origin and the session's control path, no query, no token. */
export function controlSocketUrl(baseUrl: string, sessionId: string): string {
  const origin = new URL(baseUrl);
  const scheme = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${origin.host}/api/v2/playback/sessions/${encodeURIComponent(sessionId)}/control/ws`;
}

/** The subprotocols to offer: the protocol first, then the ticket. */
export function socketProtocols(ticket: string): string[] {
  return [CONTROL_PROTOCOL, TICKET_PROTOCOL_PREFIX + ticket];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A server frame as a command for this session, or null for everything that is ignored without an
 * answer: text that is no JSON, events, a frame without ids, another session's, an unknown name.
 */
export function parseCommand(text: unknown, sessionId: string): ControlCommand | null {
  // Narrowing only: a socket may deliver binary data, and JSON.parse takes text.
  if (typeof text !== 'string') return null;
  let frame: unknown;
  try {
    frame = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(frame) || frame.type !== 'command') return null;
  const { command_id: commandId, session_id: frameSession, name } = frame;
  if (typeof commandId !== 'string' || frameSession !== sessionId) return null;
  if (!KNOWN_COMMANDS.includes(name)) return null;
  const issuedBy = isRecord(frame.issued_by) ? frame.issued_by.kind : undefined;
  return {
    commandId,
    name: name as CommandName,
    reason: typeof frame.reason === 'string' ? frame.reason.trim() : '',
    issuedBy: typeof issuedBy === 'string' ? issuedBy : '',
    payload: isRecord(frame.payload) ? frame.payload : {},
  };
}

export function helloFrame(sessionId: string, client: ClientIdentity): string {
  return JSON.stringify({
    type: 'hello',
    session_id: sessionId,
    client: { name: client.name, version: client.version },
    capabilities: { commands: [...HANDLED_COMMANDS] },
  });
}

export function ackFrame(command: ControlCommand, sessionId: string): string {
  return JSON.stringify({
    type: 'ack',
    command_id: command.commandId,
    session_id: sessionId,
    status: 'accepted',
  });
}

export function resultFrame(
  command: ControlCommand,
  sessionId: string,
  outcome: CommandOutcome,
): string {
  return JSON.stringify({
    type: 'result',
    command_id: command.commandId,
    session_id: sessionId,
    ...outcome,
  });
}
