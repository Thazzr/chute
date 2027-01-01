// Test helper: Samsung's globals as a 2024 TV answers them. `vi.unstubAllGlobals()` removes them.
import { vi } from 'vitest';

export const TIZEN_USER_AGENT =
  'Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) AppleWebKit/537.36 (KHTML, like Gecko) 108.0.5359.1/8.0 TV Safari/537.36';

export function installFakeTizen() {
  const fake = {
    registerKey: vi.fn(),
    exit: vi.fn(),
    getDuid: vi.fn(() => 'the-duid'),
    getCapability: vi.fn((key: string) => (key.endsWith('platform.version') ? '8.0' : 'other')),
  };
  vi.stubGlobal('tizen', {
    application: { getCurrentApplication: () => ({ exit: fake.exit }) },
    systeminfo: {
      getCapability: fake.getCapability,
      getPropertyValue: (_: string, onSuccess: (panel: object) => void) =>
        onSuccess({ panelWidth: 3840, panelHeight: 2160 }),
    },
    tvinputdevice: { registerKey: fake.registerKey },
  });
  vi.stubGlobal('webapis', {
    productinfo: {
      getModelCode: () => '24_PONTUSM',
      getFirmware: () => {
        throw { name: 'SecurityError', message: 'no privilege' };
      },
      getDuid: fake.getDuid,
    },
    avinfo: { isHdrTvSupport: () => true },
    avplay: {},
  });
  return fake;
}
