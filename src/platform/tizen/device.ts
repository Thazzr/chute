import { readBasicDeviceInfo } from '../shared/deviceBasics';
import type { DeviceInfo } from '../types';

const PANEL_TIMEOUT_MS = 3000;

// Named queries only. `http://tizen.org/system/tizenid` and `productinfo.getDuid` identify the
// device and are never asked.
const CAPABILITIES = [
  'http://tizen.org/feature/platform.version',
  'http://tizen.org/system/model_name',
  'http://tizen.org/system/build.release',
  'http://tizen.org/feature/screen.width',
  'http://tizen.org/feature/screen.height',
];

const PRODUCT_QUERIES: TizenProductQuery[] = [
  'getFirmware',
  'getModel',
  'getRealModel',
  'getModelCode',
  'isUdPanelSupported',
  'is8KPanelSupported',
  'isUHDAModel',
  'isOledPanelSupported',
];

/**
 * Samsung's user agent names the engine by its bare version ("… like Gecko) 108.0.5359.1/8.0 TV
 * Safari/537.36"); the form with "Chrome/" is accepted too.
 */
export function readChromeMajor(): number | null {
  const match = / (?:Chrome\/)?(\d+)\.\d+\.\d+\.\d/.exec(navigator.userAgent);
  return match ? Number(match[1]) : null;
}

function readPanel(): Promise<string> {
  return new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('no answer')), PANEL_TIMEOUT_MS);
    window.tizen!.systeminfo!.getPropertyValue(
      'PANEL',
      (panel) => resolve(`${panel.panelWidth} × ${panel.panelHeight}`),
      reject,
    );
  });
}

/** Each answer under the name of its query. A missing API or a refused call answers with its error. */
async function readTizenFacts(): Promise<Record<string, string>> {
  const facts: Record<string, string> = {};
  const ask = async (name: string, query: () => unknown) => {
    try {
      facts[name] = String(await query());
    } catch (error) {
      // Samsung's WebAPIException has the fields of an Error without being one.
      const { name: kind, message } = error as Error;
      facts[name] = `${kind}: ${message}`;
    }
  };
  for (const key of CAPABILITIES) {
    await ask(key, () => window.tizen!.systeminfo!.getCapability(key));
  }
  await ask('systeminfo PANEL', readPanel);
  for (const query of PRODUCT_QUERIES) {
    await ask(`productinfo.${query}`, () => window.webapis!.productinfo![query]!());
  }
  await ask('avinfo.isHdrTvSupport', () => window.webapis!.avinfo!.isHdrTvSupport());
  await ask('typeof webapis.avplay', () => typeof window.webapis!.avplay);
  return facts;
}

export async function readDeviceInfo(): Promise<DeviceInfo> {
  return {
    platform: 'tizen',
    ...readBasicDeviceInfo(),
    chromeMajor: readChromeMajor(),
    tizenFacts: await readTizenFacts(),
  };
}
