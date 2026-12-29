import type { Platform, SystemVersion } from '../../platform';

const FORM = 'https://github.com/Thazzr/chute/issues/new?template=bug_report.yml';

/** What the app fills in, by the ids of the fields in `.github/ISSUE_TEMPLATE/bug_report.yml`. */
export const REPORT_FIELDS = ['app', 'tv', 'webos'] as const;
export type ReportDetails = Record<(typeof REPORT_FIELDS)[number], string | null>;

/** `version` is the answer of `platform.readSystemVersion()`, null until it is there. */
export function reportDetails(platform: Platform, version: SystemVersion | null): ReportDetails {
  // Shown to the viewer, who sends it; nothing in the app is decided by it.
  // eslint-disable-next-line no-restricted-syntax
  const model = platform.readModelName?.();
  return {
    app: __APP_VERSION__,
    tv: model ? [platform.manufacturer, model].filter(Boolean).join(' ') : null,
    webos: version && versionText(version),
  };
}

function versionText({ sdkVersion, firmwareVersion }: SystemVersion): string {
  return firmwareVersion ? `${sdkVersion} (firmware ${firmwareVersion})` : sdkVersion;
}

/** The bug form with the known fields filled in; one that is unknown is left for the viewer. */
export function reportUrl(details: ReportDetails): string {
  return REPORT_FIELDS.reduce((url, field) => {
    const value = details[field];
    return value ? `${url}&${field}=${encodeURIComponent(value)}` : url;
  }, FORM);
}
