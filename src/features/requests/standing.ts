// Where a title stands: what its card and its page say of its request, and whether the request can still
// be taken back.
import { Ban, CircleCheck, Clock, Hourglass, Library, type LucideIcon } from 'lucide-react';
import type { components } from '../../api/generated/schema';
import type { MessageKey } from '../../i18n';
import type { RequestTitle } from './queries';

/** The word for it, and the icon beside the word on the title's page. */
export interface Standing {
  word: MessageKey;
  icon: LucideIcon;
}

const AVAILABLE: Standing = { word: 'requests.state.available', icon: Library };
const STATES = new Map<string | undefined, Standing>([
  ['approved', { word: 'requests.state.approved', icon: CircleCheck }],
  ['processing', { word: 'requests.state.processing', icon: Hourglass }],
  ['partially_available', { word: 'requests.partial', icon: Library }],
  ['available', AVAILABLE],
]);
const REASONS = new Map<string | undefined, MessageKey>([
  ['quota_exceeded', 'requests.reason.quotaExceeded'],
  ['blocked', 'requests.reason.blocked'],
]);

/**
 * How far the request of a title is, else that the library has it, else why it cannot be requested.
 * Null when there is nothing to say: it can be requested.
 */
export function standing({
  availability,
  request,
}: Pick<RequestTitle, 'availability' | 'request'>): Standing | null {
  // Pending, or a state this version does not know: there is a request, that much is true.
  if (request.status) {
    return STATES.get(request.state) ?? { word: 'requests.requested', icon: Clock };
  }
  if (availability === 'available') return AVAILABLE;
  if (request.requestable) return null;
  return { word: REASONS.get(request.reason) ?? 'requests.reason.other', icon: Ban };
}

/** Whether an account can take a request back: it is its own, and no download server has been given it. */
export function mayWithdraw(
  request: components['schemas']['MediaRequest'],
  accountId: string | undefined,
): boolean {
  const { requested_by_user_id: requester, outcome, status, targets } = request;
  return (
    requester !== undefined &&
    requester === accountId &&
    outcome === 'active' &&
    (status === 'pending' ||
      (status === 'approved' && targets.every((target) => target.status === 'failed')))
  );
}
