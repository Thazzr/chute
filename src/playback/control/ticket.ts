// The ticket for one connection of the control socket: single use, so every attempt mints its own.
import { toApiError, type SiloClient } from '../../api/client';
import { withTimeout } from '../../api/transport/timeout';
import { PAUSED_TIMEOUT_CODE } from '../session/replan';
import type { MintResult } from './ControlChannel';
import { isUsableTicket } from './protocol';

/** A ticket request that takes longer counts as failed and is tried again. */
export const MINT_TIMEOUT_MS = 10_000;

export async function mintTicket(
  client: SiloClient,
  sessionId: string,
  installationId: string,
): Promise<MintResult> {
  try {
    const { data, error, response } = await withTimeout(
      null,
      (signal) =>
        client.POST('/api/v2/playback/sessions/{session_id}/control/ws-ticket', {
          params: { path: { session_id: sessionId } },
          body: { installation_id: installationId },
          signal,
        }),
      MINT_TIMEOUT_MS,
    );
    if (data)
      return isUsableTicket(data) ? { kind: 'ticket', ticket: data.ticket } : { kind: 'failed' };
    const problem = toApiError(error, response);
    if (response.status === 410) {
      return { kind: 'gone', pausedTimeout: problem.code === PAUSED_TIMEOUT_CODE };
    }
    return {
      kind: 'failed',
      ...(problem.retryAfter !== undefined ? { retryAfter: problem.retryAfter } : {}),
    };
  } catch {
    return { kind: 'failed' };
  }
}
