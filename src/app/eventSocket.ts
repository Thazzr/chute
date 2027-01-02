import { toApiError } from '../api/client';
import type { SiloContextValue } from './SiloContext';
import { openTicketSocket, parseFrame } from './ticketSocket';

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
  /** The app is in the foreground again, with a socket or without one. */
  onReturn: () => void;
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
  silo: SiloContextValue,
  { channels, onGap, onAccessChanged, onDisconnect, onReturn }: Subscription,
) {
  const { client } = silo;
  let requested: string[] | undefined;
  let subscribed: string[] | undefined;
  let missed = false;

  const socket = openTicketSocket(silo, {
    protocol: 'silo.events.v2',
    async mint(signal) {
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
      return {
        path: `/api/v2/events/ws?channels=${requested.map(encodeURIComponent).join(',')}`,
        answer: await client.POST('/api/v2/events/ws-ticket', { signal }),
      };
    },
    onMessage(data) {
      const frame: Frame | null = parseFrame(data);
      if (!frame) return;
      if (frame.type === 'access_changed') return socket.accessChanged();
      if (!subscribed && frame.type === 'subscribed') {
        const accepted = frame.channels;
        if (!Array.isArray(accepted)) return socket.release();
        subscribed = requested!.filter((name) => accepted.includes(name));
        if (!subscribed.length) return socket.release();
        socket.confirm();
        if (missed) onGap();
        missed = false;
        return;
      }
      if (typeof frame.channel === 'string' && subscribed?.includes(frame.channel)) {
        channels[frame.channel]!(frame);
      }
    },
    onState(state) {
      if (state === 'connecting') subscribed = undefined;
      if (state === 'disconnected') missed = true;
    },
    onAccessChanged() {
      // Everything is read again anyway.
      missed = false;
      onAccessChanged();
    },
    onRelease: onDisconnect,
    onReturn,
  });
  return socket.stop;
}
