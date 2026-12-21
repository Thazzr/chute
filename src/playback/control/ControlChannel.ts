// One playback session's control socket: mints a ticket, connects, says hello, answers the
// server's commands and reconnects when the connection goes. No React, no knowledge of the player:
// the commands are run by the handler the owner passes in. Timers come from the globals.
import {
  ackFrame,
  helloFrame,
  parseCommand,
  resultFrame,
  socketProtocols,
  type ClientIdentity,
  type CommandOutcome,
  type ControlCommand,
} from './protocol';

/** The part of a WebSocket the channel uses. */
export interface ControlSocket {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string): void;
  close(): void;
}

export type MintResult =
  | { kind: 'ticket'; ticket: string }
  /** The server ended the session (410); `pausedTimeout` when it was paused too long. */
  | { kind: 'gone'; pausedTimeout: boolean }
  /** Any other failure; `retryAfter` in seconds, from the answer's header. */
  | { kind: 'failed'; retryAfter?: number };

export interface ControlChannelDeps {
  sessionId: string;
  url: string;
  client: ClientIdentity;
  /** A fresh ticket for every connection attempt; never throws. */
  mint(): Promise<MintResult>;
  createSocket(url: string, protocols: string[]): ControlSocket;
  /** Runs a command; a rejection is answered as `rejected`, with the error's message as its code. */
  run(command: ControlCommand): Promise<void>;
  /** The ticket request found the session ended for having been paused too long. */
  onPausedTimeout(): void;
}

/** The wait before attempt n+1 after n failures in a row; the last step repeats. */
export const RECONNECT_DELAYS_MS = [500, 1_000, 2_000, 5_000, 10_000, 30_000];
/** A `Retry-After` raises the wait to itself, up to this. */
export const MAX_RETRY_AFTER_MS = 60_000;

const SOCKET_OPEN = 1;
/** The commands after which the session is over and the channel with it. */
const ENDING_COMMANDS: readonly string[] = ['stop', 'terminate'];

/** The rejection's code: an error's own message (a DOMException is no Error everywhere). */
function failureCode(error: unknown): string {
  const message =
    typeof error === 'object' && error !== null && 'message' in error ? error.message : '';
  return typeof message === 'string' && message !== '' ? message : 'command_failed';
}

export class ControlChannel {
  private closed = false;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private socket: ControlSocket | null = null;
  /** Command ids seen on the current connection. */
  private seen = new Set<string>();
  /** Stop and terminate commands that are still running: the socket stays up for their result. */
  private ending = 0;

  constructor(private readonly deps: ControlChannelDeps) {}

  get sessionId(): string {
    return this.deps.sessionId;
  }

  start(): void {
    void this.connect();
  }

  /** Ends the channel for good: no reconnect, and the socket closes (after a running stop's result). */
  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    if (this.ending === 0) this.releaseSocket();
  }

  private releaseSocket(): void {
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private async connect(): Promise<void> {
    const minted = await this.deps.mint();
    if (this.closed) return;
    if (minted.kind === 'gone') {
      if (minted.pausedTimeout) this.deps.onPausedTimeout();
      return;
    }
    if (minted.kind === 'failed') {
      this.retry(minted.retryAfter);
      return;
    }
    let socket: ControlSocket;
    try {
      socket = this.deps.createSocket(this.deps.url, socketProtocols(minted.ticket));
    } catch {
      this.retry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.failures = 0;
      this.seen = new Set();
      this.send(socket, helloFrame(this.deps.sessionId, this.deps.client));
    };
    socket.onmessage = (event) => this.receive(socket, event.data);
    // An error is always followed by the close, which reconnects.
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      // A socket the channel let go of (or replaced) says nothing any more.
      if (socket !== this.socket) return;
      this.retry();
    };
  }

  private retry(retryAfterSeconds?: number): void {
    // The app closed the channel (a running stop kept the socket up): no new attempt.
    if (this.closed) return;
    const step = RECONNECT_DELAYS_MS[Math.min(this.failures, RECONNECT_DELAYS_MS.length - 1)]!;
    this.failures += 1;
    const asked = Math.min((retryAfterSeconds ?? 0) * 1000, MAX_RETRY_AFTER_MS);
    this.timer = setTimeout(() => void this.connect(), Math.max(step, asked));
  }

  private send(socket: ControlSocket, frame: string): void {
    if (socket.readyState === SOCKET_OPEN) socket.send(frame);
  }

  private receive(socket: ControlSocket, data: unknown): void {
    if (this.closed) return;
    const command = parseCommand(data, this.deps.sessionId);
    if (!command || this.seen.has(command.commandId)) return;
    this.seen.add(command.commandId);
    this.send(socket, ackFrame(command, this.deps.sessionId));
    void this.execute(socket, command);
  }

  private async execute(socket: ControlSocket, command: ControlCommand): Promise<void> {
    const ends = ENDING_COMMANDS.includes(command.name);
    if (ends) this.ending += 1;
    let outcome: CommandOutcome = { status: 'completed' };
    try {
      await this.deps.run(command);
    } catch (error) {
      outcome = { status: 'rejected', error: failureCode(error) };
    }
    this.send(socket, resultFrame(command, this.deps.sessionId, outcome));
    if (!ends) return;
    this.ending -= 1;
    // The session is over once a stop went through; a refused one leaves the channel as it was.
    if (outcome.status === 'completed') this.close();
    else if (this.closed && this.ending === 0) this.releaseSocket();
  }
}
