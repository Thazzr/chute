// Typed fixtures for requests: what a server that takes them says, and one that was made.
import type { components } from '../api/generated/schema';
import { account, BASE_URL } from './apiFixtures';

type S = components['schemas'];

export const REQUESTS = `${BASE_URL}/api/v2/requests`;

/** This profile may request titles. */
export const requestsStatus = (
  overrides: Partial<S['FeatureStatus']> = {},
): S['FeatureStatus'] => ({
  state: 'available',
  revision: 'r1',
  requests_enabled: true,
  allowed: true,
  discover_rows_supported: true,
  download_progress_supported: true,
  follow_supported: true,
  missing_seasons_requestable: true,
  rating_restrictions_enforced: true,
  remove_failed_supported: true,
  season_requests_supported: true,
  watchlist_requests: false,
  watchlist_titles_supported: true,
  ...overrides,
});

/** A request of `account` that waits for approval. */
export const mediaRequest = (overrides: Partial<S['MediaRequest']> = {}): S['MediaRequest'] => ({
  id: 'r1',
  provider: 'tmdb',
  media_type: 'series',
  tmdb_id: 203,
  title: 'Night Bus Society',
  requested_by_user_id: account.id,
  source: 'direct',
  is_anime: false,
  state: 'pending',
  status: 'pending',
  outcome: 'active',
  seasons: [],
  season_progress: [],
  targets: [],
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  ...overrides,
});
