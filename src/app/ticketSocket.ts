// What every socket the server opens for a one-use ticket needs: a fresh ticket per connection, the
// waits between attempts, the meaning of the close codes, and leaving and coming back to the app.
// What is said over it belongs to its owner.
import { toApiError } from '../api/client';
import type { components } from '../api/generated/schema';
import { SiloApiError } from '../api/problem';
import type { SiloContextValue } from './SiloContext';

const SOCKET_OPEN = 1;

export type SocketState = 'connecting' | 'connected' | 'disconnected';

interface Owner {
  protocol: string;
  /** What the growing waits between attempts end at. */
  longestWaitMs?: number;
  /** Asks for a ticket and names the path it opens; nothing when the server offers none. */
  mint(signal: AbortSignal): Promise<
    | {
        path: string;
        answer: {
          data?: components['schemas']['EventsSocketTicket'];
          error?: unknown;
          response: Response;
        };
      }
    | undefined
  >;
  onMessage(data: unknown): void;
  /** `connected` follows the owner's own `confirm`, not the handshake. */
  onState(state: SocketState): void;
  /** The server will not have this socket: nothing more is tried until the app is left and back. */
  onGiveUp?(): void;
  onAccessChanged?(): void;
  /** The connection was let go from here, not lost. */
  onRelease?(): void;
  /** The app is in the foreground again, with a socket or without one. */
  onReturn?(): void;
}

/** A frame's fields, or null for what is no JSON. */
export function parseFrame(text: unknown, revive?: (key: string, value: unknown) => unknown) {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text, revive) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

export function openTicketSocket({ baseUrl, session }: SiloContextValue, owner: Owner) {
  const { protocol, longestWaitMs = 30_000 } = owner;
  const { protocol: scheme, host } = new URL(baseUrl);
  const origin = `${scheme === 'https:' ? 'wss:' : 'ws:'}//${host}`;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryAfter = 0;
  let pending: AbortController | undefined;
  let socket: WebSocket | undefined;
  let confirmed = false;
  let delay = 1000;

  function release() {
    pending?.abort();
    clearTimeout(retry);
    retry = undefined;
    owner.onRelease?.();
    const previous = socket;
    socket = undefined;
    previous?.close();
    owner.onState('disconnected');
  }

  function reconnect(wait = 0) {
    owner.onState('disconnected');
    retryAfter = Date.now() + wait;
    retry = setTimeout(connect, Math.max(wait, delay * (1 - Math.random() / 2)));
    delay = Math.min(longestWaitMs, delay * 2);
  }

  function accessChanged() {
    // A frame that says so and its 4001 close are one change. Retire the socket before either can repeat it.
    release();
    owner.onAccessChanged?.();
    void connect();
  }

  async function connect() {
    pending = new AbortController();
    const { signal } = pending;
    owner.onState('connecting');
    try {
      const minted = await owner.mint(signal);
      if (signal.aborted) return;
      if (!minted) return owner.onGiveUp?.();
      const { data, error, response } = minted.answer;
      if (!data) throw toApiError(error, response);
      // A ticket for another protocol ends it here: its handshake would fail like a passing fault,
      // and be tried again for good.
      if (
        data.protocol !== protocol ||
        typeof data.ticket !== 'string' ||
        !/^[A-Za-z0-9_-]+$/.test(data.ticket)
      )
        return owner.onGiveUp?.();

      const token = session.get()?.accessToken;
      const connection = new WebSocket(origin + minted.path, [
        protocol,
        `silo.ticket.${data.ticket}`,
      ]);
      socket = connection;
      confirmed = false;
      connection.onopen = () => {
        if (socket !== connection || connection.protocol === protocol) return;
        release();
        owner.onGiveUp?.();
      };
      connection.onmessage = (message) => {
        if (socket === connection) owner.onMessage(message.data);
      };
      connection.onclose = ({ code }) => {
        if (socket !== connection) return;
        socket = undefined;
        if (code === 4001) return accessChanged();
        // Scheduled expiry renews immediately. Only a failed renewal leaves a gap.
        if (confirmed && code === 4003) return void connect();
        // Let the shared client refresh a revoked credential, unless it already did.
        if (code === 4002 && session.get()?.accessToken === token) {
          session.update({ accessToken: '', expiresAt: 0 });
        }
        reconnect(code === 4002 ? 30_000 : code === 4004 ? 5000 : 0);
      };
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof SiloApiError) {
        if (error.status < 500 && error.status !== 429) return owner.onGiveUp?.();
        return reconnect(Math.min(error.retryAfter ?? 0, 60) * 1000);
      }
      reconnect();
    }
  }

  function visibility() {
    if (document.hidden) {
      release();
      pending = undefined;
    } else if (!pending && retry === undefined) {
      // Backgrounding cancels the timer, not the server's deadline.
      const remaining = retryAfter - Date.now();
      if (remaining > 0) retry = setTimeout(connect, remaining);
      else void connect();
    }
  }
  function visibilityChanged() {
    visibility();
    if (!document.hidden) owner.onReturn?.();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  visibility();
  return {
    /** The server has let this connection in: the next loss starts with the short wait again. */
    confirm() {
      if (confirmed) return;
      confirmed = true;
      delay = 1000;
      owner.onState('connected');
    },
    accessChanged,
    release,
    /** False when there is no open connection to send over. */
    send(frame: object) {
      if (socket?.readyState !== SOCKET_OPEN) return false;
      socket.send(JSON.stringify(frame));
      return true;
    },
    stop() {
      document.removeEventListener('visibilitychange', visibilityChanged);
      release();
    },
  };
}
