import { toApiError } from '../api/client';
import { SiloApiError } from '../api/problem';
import type { SiloContextValue } from './SiloContext';

const PROTOCOL = 'silo.events.v2';

interface Frame {
  type?: unknown;
  channels?: unknown;
  channel?: unknown;
  event?: unknown;
  data?: unknown;
}

interface Subscription {
  channels: Record<string, (frame: Frame) => void>;
  onGap: () => void;
  onAccessChanged: () => void;
  onDisconnect: () => void;
}

function parseFrame(text: unknown) {
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text) as Frame | null;
  } catch {
    return null;
  }
}

/** All channels share a ticket bound to one profile proof. Refreshing the access token alone keeps it. */
export function watchEvents(silo: SiloContextValue, listen: (profileId: string) => Subscription) {
  const { session } = silo;
  let profileId: string | undefined;
  let proof: string | undefined;
  let stop: (() => void) | undefined;
  const sync = () => {
    const current = session.get();
    if (profileId === current?.profileId && proof === current?.profileToken) return;
    stop?.();
    profileId = current?.profileId;
    proof = current?.profileToken;
    stop = profileId ? subscribe(silo, listen(profileId)) : undefined;
  };
  const off = session.on('changed', sync);
  sync();
  return () => {
    off();
    stop?.();
  };
}

function subscribe(
  { baseUrl, client, session }: SiloContextValue,
  { channels, onGap, onAccessChanged, onDisconnect }: Subscription,
) {
  const origin = new URL(baseUrl);
  const scheme = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = `${scheme}//${origin.host}/api/v2/events/ws`;
  let requested: string[] | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryAfter = 0;
  let pending: AbortController | undefined;
  let socket: WebSocket | undefined;
  let delay = 1000;
  let catchUp = document.hidden;

  function disconnect() {
    pending?.abort();
    clearTimeout(retry);
    retry = undefined;
    onDisconnect();
    const previous = socket;
    socket = undefined;
    previous?.close();
  }

  function reconnect(wait = 0) {
    catchUp = true;
    retryAfter = Date.now() + wait;
    retry = setTimeout(connect, Math.max(wait, delay * (1 - Math.random() / 2)));
    delay = Math.min(30_000, delay * 2);
  }

  function accessChanged() {
    // The frame and its 4001 close are one change. Retire the socket before either can repeat it.
    disconnect();
    catchUp = false;
    onAccessChanged();
    void connect();
  }

  async function connect() {
    pending = new AbortController();
    const { signal } = pending;
    try {
      if (!requested) {
        const { data, error, response } = await client.GET('/api/v2/events/capabilities', {
          signal,
        });
        if (signal.aborted) return;
        if (!data) throw toApiError(error, response);
        if (
          data.state !== 'available' ||
          data.schema_version !== 1 ||
          data.allowed !== true ||
          data.declared_channels !== true ||
          !(data.max_requested_channels >= 1) ||
          !Array.isArray(data.channels)
        )
          return;
        requested = Object.keys(channels)
          .filter((name) => data.channels.includes(name))
          .slice(0, data.max_requested_channels);
      }
      if (!requested.length) return;
      const { data, error, response } = await client.POST('/api/v2/events/ws-ticket', { signal });
      if (signal.aborted) return;
      if (!data) throw toApiError(error, response);
      if (
        data.protocol !== PROTOCOL ||
        typeof data.ticket !== 'string' ||
        !/^[A-Za-z0-9_-]+$/.test(data.ticket) ||
        !(data.expires_in > 0) ||
        !(data.max_connection_seconds > 0)
      )
        return;

      const token = session.get()?.accessToken;
      const names = requested;
      const connection = new WebSocket(
        `${url}?channels=${names.map(encodeURIComponent).join(',')}`,
        [PROTOCOL, `silo.ticket.${data.ticket}`],
      );
      socket = connection;
      let subscribed: string[] | undefined;
      connection.onopen = () => {
        if (socket === connection && connection.protocol !== PROTOCOL) disconnect();
      };
      connection.onmessage = (message) => {
        if (socket !== connection) return;
        const frame = parseFrame(message.data);
        if (!frame) return;
        if (frame.type === 'access_changed') return accessChanged();
        if (!subscribed && frame.type === 'subscribed') {
          const accepted = frame.channels;
          if (!Array.isArray(accepted)) return disconnect();
          subscribed = names.filter((name) => accepted.includes(name));
          if (!subscribed.length) return disconnect();
          delay = 1000;
          if (catchUp) onGap();
          catchUp = false;
          return;
        }
        if (typeof frame.channel === 'string' && subscribed?.includes(frame.channel)) {
          channels[frame.channel]!(frame);
        }
      };
      connection.onclose = ({ code }) => {
        if (socket !== connection) return;
        socket = undefined;
        if (code === 4001) return accessChanged();
        // Scheduled expiry renews immediately. Only a failed renewal leaves a gap to replay.
        if (subscribed && code === 4003) return void connect();
        // Let the shared client refresh a revoked credential, unless it already did.
        if (code === 4002 && session.get()?.accessToken === token) {
          session.update({ accessToken: '', expiresAt: 0 });
        }
        reconnect(code === 4002 ? 30_000 : code === 4004 ? 5000 : 0);
      };
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof SiloApiError) {
        if (error.status < 500 && error.status !== 429) return;
        return reconnect(Math.min(error.retryAfter ?? 0, 60) * 1000);
      }
      reconnect();
    }
  }

  function visibility() {
    if (document.hidden) {
      disconnect();
      pending = undefined;
      catchUp = true;
    } else if (!pending && retry === undefined) {
      // Backgrounding cancels the timer, not the server's deadline.
      const remaining = retryAfter - Date.now();
      if (remaining > 0) retry = setTimeout(connect, remaining);
      else void connect();
    }
  }
  document.addEventListener('visibilitychange', visibility);
  visibility();
  return () => {
    document.removeEventListener('visibilitychange', visibility);
    disconnect();
  };
}
