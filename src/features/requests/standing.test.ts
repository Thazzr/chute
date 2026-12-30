import { expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { translate } from '../../i18n';
import { account } from '../../test/apiFixtures';
import { mediaRequest } from '../../test/requestsFixtures';
import { endAction, mayWithdraw, standing } from './standing';

type S = components['schemas'];

it.each<[string | null, Partial<S['RequestMediaState']>, availability?: string]>([
  ['Requested', { status: 'pending', state: 'pending' }],
  ['Approved', { status: 'approved', state: 'approved' }],
  ['Processing', { status: 'downloading', state: 'processing' }],
  ['Partly there', { status: 'completed', state: 'partially_available' }, 'available'],
  ['Available', { status: 'completed', state: 'available' }],
  ['Declined', { status: 'pending', state: 'declined' }],
  ['Withdrawn', { status: 'pending', state: 'cancelled' }],
  ['Failed', { status: 'queued', state: 'failed' }],
  ['Requested', { status: 'queued', state: 'a_newer_state' }],
  // Some of its seasons are asked for, and the others still can be.
  ['Approved', { status: 'approved', state: 'approved', requestable: true }],
  ['Available', { requestable: true }, 'available'],
  [null, { requestable: true }],
  ['Limit reached', { reason: 'quota_exceeded' }],
  ['Blocked', { reason: 'blocked' }],
  ['Unavailable', { reason: 'a_newer_reason' }],
])('says "%s" of a title with %o', (word, request, availability = 'missing') => {
  const found = standing({
    availability,
    request: { requestable: false, following: false, requested_by_viewer: false, ...request },
  });
  expect(found && translate('en', found.word)).toBe(word);
});

const target = (status: string): S['RequestTarget'] => ({
  id: `target-${status}`,
  request_id: 'r1',
  status,
  quality: '1080p',
  is_anime: false,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
});

it.each<[string, boolean, Partial<S['MediaRequest']>, accountId?: string]>([
  ['their own that waits for approval', true, {}],
  ['their own that no download server has yet', true, { status: 'approved' }],
  [
    'their own that every download server refused',
    true,
    { status: 'approved', targets: [target('failed'), target('failed')] },
  ],
  [
    'their own that a download server has',
    false,
    { status: 'approved', targets: [target('failed'), target('queued')] },
  ],
  ['their own that is being downloaded', false, { status: 'downloading' }],
  ['their own that was declined', false, { outcome: 'declined' }],
  ['one of another account', false, {}, 'user-2'],
])('a viewer may withdraw %s: %s', (_, allowed, request, accountId = account.id) => {
  expect(mayWithdraw(mediaRequest(request), accountId)).toBe(allowed);
});

it('nobody may withdraw a request of an unknown account, also not when their own is unknown', () => {
  expect(mayWithdraw(mediaRequest({ requested_by_user_id: undefined }), undefined)).toBe(false);
});

const FAILED = { state: 'failed', status: 'queued', outcome: 'failed' };
it.each<[string, string | null, Partial<S['MediaRequest']>, removes?: boolean]>([
  ['one that waits for approval', 'withdraw', {}],
  ['one that is being downloaded', null, { state: 'processing', status: 'downloading' }],
  ['one that failed', 'remove', { ...FAILED, targets: [target('failed')] }],
  [
    'one that failed after it brought something',
    null,
    { ...FAILED, targets: [target('completed'), target('failed')] },
  ],
  ['one that failed, on a server that removes none', null, FAILED, false],
])('the list offers for %s: %s', (_, action, request, removes = true) => {
  expect(endAction(mediaRequest(request), account.id, removes)).toBe(action);
});
