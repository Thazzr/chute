// The few members of Samsung's globals the app uses. `tizen` is injected by the TV; `webapis` comes
// from the script the package step adds (scripts/package-tizen-lib.mjs). Any of them can be missing
// on an older TV. `getDuid` is left out on purpose: the app never reads a device identifier.

type TizenProductQuery =
  | 'getFirmware'
  | 'getModel'
  | 'getRealModel'
  | 'getModelCode'
  | 'isUdPanelSupported'
  | 'is8KPanelSupported'
  | 'isUHDAModel'
  | 'isOledPanelSupported';

interface TizenPanel {
  panelWidth: number;
  panelHeight: number;
}

interface Window {
  tizen?: {
    application?: { getCurrentApplication(): { exit(): void } };
    systeminfo?: {
      getCapability(key: string): unknown;
      getPropertyValue(
        property: 'PANEL',
        onSuccess: (panel: TizenPanel) => void,
        onError: (error: unknown) => void,
      ): void;
    };
    tvinputdevice?: { registerKey(name: string): void };
  };
  webapis?: {
    productinfo?: Partial<Record<TizenProductQuery, () => string | boolean>>;
    avinfo?: { isHdrTvSupport(): boolean };
    avplay?: object;
  };
}
