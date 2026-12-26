import type { Area } from './area.ts';

/** The server itself, sign-in and sign-out, and the household's profiles. */
export interface AuthOptions {
  /** Shown as the server's name. */
  name?: string;
  /** The access token this server hands out. */
  token?: string;
  /** Whether the server offers sign-in with a code. */
  code?: boolean;
  /** Whether the server offers password sign-in. */
  password?: boolean;
  /** The device-code sign-in is never approved: the code screen stays (for the reachability audit). */
  codePending?: boolean;
  /** The household's profiles; one primary profile without a PIN when omitted. */
  profiles?: FakeProfile[];
  /**
   * The first request that carries a profile token is refused with 403 `profile_verification_required`,
   * as when the profile's PIN changed or the login ended; later ones are served.
   */
  rejectProfileTokenOnce?: boolean;
}

export interface FakeProfile {
  id: string;
  name: string;
  has_pin: boolean;
  is_primary: boolean;
  is_child: boolean;
}

export const authArea: Area = (options) => {
  const { name = 'E2E Silo', token = 'fake-access', code = true, password = false } = options;
  const tokens = {
    access_token: token,
    refresh_token: `${token}-refresh`,
    expires_in: 3600,
    user: { id: 'user-1', username: 'viewer', role: 'user' },
  };
  const profiles: FakeProfile[] = [
    ...(options.profiles ?? [
      { id: 'profile-1', name: 'Alex', has_pin: false, is_primary: true, is_child: false },
    ]),
  ];
  let polls = 0;
  let profileTokenRejected = false;
  return {
    recordedBodies: /^\/api\/v2\/(auth\/login|profiles)$/,
    answer({ route, headers, body, send, sendNothing }) {
      if (options.rejectProfileTokenOnce && !profileTokenRejected && headers['x-profile-token']) {
        profileTokenRejected = true;
        return send(403, {
          type: 'https://silo.example/problems/profile_verification_required',
          code: 'profile_verification_required',
          title: 'Profile verification required',
          status: 403,
        });
      }
      switch (route) {
        case 'GET /api/v2/system/info':
          return send(200, { api_major: 2, server_version: 'fake' });
        case 'GET /api/v2/auth/providers':
          return send(200, {
            items: [
              { id: 'local', display_name: 'Silo account', mode: 'credentials', default: true },
            ],
            password_login: password,
          });
        case 'POST /api/v2/auth/login':
          return send(200, tokens);
        case 'POST /api/v2/auth/refresh':
          // After a relaunch the app holds only the refresh token and asks for an access token.
          return send(200, tokens);
        case 'POST /api/v2/auth/logout':
          return sendNothing();
        case 'GET /api/v2/auth/device/capability':
          return send(200, { state: code ? 'available' : 'disabled', allowed: code, cancel: true });
        case 'POST /api/v2/auth/device/start':
          return send(201, {
            device_code: 'fake-device-code',
            user_code: '4821-7730',
            verification_uri: 'https://silo.example.test/activate',
            verification_uri_complete: 'https://silo.example.test/activate?code=48217730',
            interval: 1,
            expires_in: 900,
            expires_at: new Date(Date.now() + 900_000).toISOString(),
          });
        case 'POST /api/v2/auth/device/poll':
          polls += 1;
          if (polls < 2 || options.codePending) {
            return send(200, { status: 'pending', opened: false, poll_after: 1 });
          }
          return send(200, {
            status: 'approved',
            opened: true,
            poll_after: 1,
            profile_id: '',
            profile_token: '',
            temporary: false,
            tokens,
          });
        case 'GET /api/v2/profiles':
          return send(200, { items: profiles });
        case 'POST /api/v2/profiles': {
          const input = JSON.parse(body) as {
            name: string;
            pin?: string;
            is_child?: boolean;
          };
          const created: FakeProfile = {
            id: `profile-${profiles.length + 1}`,
            name: input.name,
            has_pin: Boolean(input.pin),
            is_primary: false,
            is_child: input.is_child === true,
          };
          profiles.push(created);
          return send(201, created);
        }
        case 'POST /api/v2/profiles/profile-2/verify-pin':
          return send(200, { valid: true, expires_at: null, profile_token: 'pvt-fake' });
        case 'GET /api/v2/theme/branding':
          return send(200, {
            server_name: name,
            login_subtitle: '',
            accent_color: '#e5a00d',
            storage_available: false,
          });
        default:
          return false;
      }
    },
  };
};
