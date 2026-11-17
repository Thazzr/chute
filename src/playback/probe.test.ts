import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hls = vi.hoisted(() => ({ supported: true }));
vi.mock('hls.js', () => ({ default: { isSupported: () => hls.supported } }));

import { getPlatform, setPlatformForTests } from '../platform';
import { collectProfileProbe } from './probe';

describe('collectProfileProbe', () => {
  beforeEach(() => {
    hls.supported = true;
  });

  afterEach(() => {
    setPlatformForTests(null);
  });

  it('reports hls.js support as hlsJs when it is supported', async () => {
    hls.supported = true;
    expect((await collectProfileProbe()).hlsJs).toBe(true);
  });

  it('reports hlsJs false when hls.js is not supported', async () => {
    hls.supported = false;
    expect((await collectProfileProbe()).hlsJs).toBe(false);
  });

  it('passes the platform panel size through', async () => {
    setPlatformForTests({
      ...getPlatform(),
      readPanelSize: () => ({ width: 3840, height: 2160 }),
    });
    expect((await collectProfileProbe()).panel).toEqual({ width: 3840, height: 2160 });
  });

  it('reports no panel when the platform has none', async () => {
    setPlatformForTests({ ...getPlatform(), readPanelSize: () => null });
    expect((await collectProfileProbe()).panel).toBeNull();
  });
});
