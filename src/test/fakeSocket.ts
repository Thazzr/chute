// A WebSocket the tests drive by hand: nothing connects, `open()` plays the part of the server's
// handshake and `receive()` of a frame. It stands in for the global WebSocket (see setup.ts), so
// the player's control channel never reaches for a network in a test.
import type { ControlSocket } from '../playback/control/ControlChannel';

const CONNECTING = 0;
const OPEN = 1;
const CLOSING = 2;
const CLOSED = 3;

export class FakeSocket implements ControlSocket {
  /** Every socket made since the test began, oldest first. */
  static instances: FakeSocket[] = [];

  readyState = CONNECTING;
  protocol = '';
  /** What the client sent, as the raw text. */
  readonly sent: string[] = [];
  /** How often the client closed it. */
  closeCalls = 0;
  /** Let the server's later drop supply the close code after the client starts closing. */
  deferClose = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCalls += 1;
    if (this.deferClose && this.readyState !== CLOSED) this.readyState = CLOSING;
    else this.drop();
  }

  /** The handshake went through. */
  open(protocol = this.protocols[0] ?? ''): void {
    this.protocol = protocol;
    this.readyState = OPEN;
    this.onopen?.(new Event('open'));
  }

  /** The server sends a frame (an object is sent as JSON). */
  receive(frame: unknown): void {
    const data = typeof frame === 'string' ? frame : JSON.stringify(frame);
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  /** The connection ends, from either side. */
  drop(code = 1006): void {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.onclose?.(new CloseEvent('close', { code }));
  }

  fail(): void {
    this.onerror?.(new Event('error'));
  }

  /** The frames the client sent, parsed. */
  frames(): Record<string, unknown>[] {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }

  static last(): FakeSocket {
    const socket = FakeSocket.instances.at(-1);
    if (!socket) throw new Error('no socket was opened');
    return socket;
  }
}
