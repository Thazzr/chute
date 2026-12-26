import type { Area } from './area.ts';

/** What the server knows of this TV's connection: the learned limit and the speed test. */
export interface ConnectionOptions {
  /**
   * The server offers `buffering_quality_v1`, and this connection has a learned limit of 4567
   * kbit/s (the settings' Quality group shows its row); a reset clears it.
   */
  learnedLimit?: boolean;
  /**
   * The server offers `connection_speed_v1` (and `buffering_quality_v1`, which its reading needs):
   * the settings get a Connection section. The probe endpoint streams 64 kB every 50 ms (about
   * 10.5 Mbit/s) until the client hangs up, with a connection receipt; `limited` answers it with a
   * 429 that asks to wait 5 s. A posted result is kept and shown by the connection read as the
   * probe.
   */
  speedTest?: boolean | 'limited';
}

export const connectionArea: Area = (options) => {
  let learnedLimit = options.learnedLimit ?? false;
  /** The speed test result the server last stored for this device. */
  let storedProbe: Record<string, unknown> | undefined;
  return {
    recordedBodies: /^\/api\/v2\/playback\/bandwidth-probe\/results$/,
    answer({ route, body, send, sendNothing, res, cors }) {
      switch (route) {
        case 'GET /api/v2/playback/bandwidth-probe': {
          if (options.speedTest === 'limited') {
            res.writeHead(429, {
              ...cors,
              'Content-Type': 'application/problem+json',
              'Retry-After': '5',
              // The page is on another origin here; a TV app loaded from file:// needs no such line.
              'Access-Control-Expose-Headers': 'Retry-After',
            });
            res.end(
              JSON.stringify({ type: 'about:blank', title: 'Too Many Requests', status: 429 }),
            );
            return true;
          }
          res.writeHead(200, {
            ...cors,
            'Access-Control-Expose-Headers': 'Silo-Connection-Receipt',
            'Content-Type': 'application/octet-stream',
            'Silo-Connection-Receipt': 'e2e-receipt',
          });
          const chunk = Buffer.alloc(64 * 1024);
          // Until the client hangs up: a steady stream, longer than any test window.
          const timer = setInterval(() => res.write(chunk), 50);
          res.on('close', () => clearInterval(timer));
          return true;
        }
        case 'POST /api/v2/playback/bandwidth-probe/results': {
          const result = JSON.parse(body) as {
            kbps: number;
            lower_bound: boolean;
            transport: string;
          };
          storedProbe = {
            kbps: result.kbps,
            lower_bound: result.lower_bound,
            transport: result.transport,
            measured_at: new Date().toISOString(),
          };
          return sendNothing();
        }
        case 'GET /api/v2/playback/connection':
          return send(200, {
            connection: 'c1',
            ...(options.speedTest ? { auto_budget_kbps: 8000 } : {}),
            ...(storedProbe ? { probe: storedProbe } : {}),
            learned_limit: learnedLimit
              ? {
                  kbps: 4567,
                  observed_at: '2026-10-17T12:00:00.000Z',
                  expires_at: '2099-01-01T00:00:00.000Z',
                }
              : null,
          });
        case 'DELETE /api/v2/playback/connection/learned-limit':
          learnedLimit = false;
          return sendNothing();
        default:
          return false;
      }
    },
  };
};
