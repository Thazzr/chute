import { readFileSync } from 'node:fs';
import { screen, waitFor } from '@testing-library/react';
import { encode } from 'uqr';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordFailure } from '../../app/failure/record';
import { getPlatform, setPlatformForTests, type SystemVersion } from '../../platform';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { FailureLogRow, ReportRow } from './DiagnosticsRows';
import { REPORT_FIELDS, reportDetails, reportUrl } from './report';

vi.mock('uqr', { spy: true });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  setPlatformForTests(null);
  localStorage.clear();
});

it('fills in fields that the bug form has', () => {
  const form = readFileSync('.github/ISSUE_TEMPLATE/bug_report.yml', 'utf8');
  const ids = Array.from(form.matchAll(/^ {4}id: (\w+)$/gm), (match) => match[1]);
  expect(ids).toEqual(expect.arrayContaining([...REPORT_FIELDS]));
});

it('leaves a field out of the link that the TV does not tell', () => {
  expect(reportUrl({ app: '1.2.3', tv: null, webos: null })).toBe(
    'https://github.com/Thazzr/chute/issues/new?template=bug_report.yml&app=1.2.3',
  );
});

it('shows a code to the bug form with version and model filled in, and says what is in it', async () => {
  setPlatformForTests({
    ...getPlatform(),
    manufacturer: 'LG',
    // eslint-disable-next-line no-restricted-syntax
    readModelName: () => 'OLED65C2 & more',
    // On webOS 26 this is the firmware, which is not what the form asks for.
    readPlatformVersion: () => '43.22.79',
    readSystemVersion: () => Promise.resolve({ sdkVersion: '11.2.0', firmwareVersion: '43.22.79' }),
  });
  renderWithSilo(<ReportRow />);
  await pressKey(KEY.enter);
  expect(screen.getByRole('dialog', { name: 'Report a problem' })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus());
  expect(vi.mocked(encode)).toHaveBeenLastCalledWith(
    `https://github.com/Thazzr/chute/issues/new?template=bug_report.yml&app=${__APP_VERSION__}&tv=LG%20OLED65C2%20%26%20more&webos=11.2.0%20(firmware%2043.22.79)`,
    expect.anything(),
  );
  expect(screen.getByText(`App version: ${__APP_VERSION__}`)).toBeInTheDocument();
  expect(screen.getByText('TV model: LG OLED65C2 & more')).toBeInTheDocument();
  expect(screen.getByText('webOS version: 11.2.0 (firmware 43.22.79)')).toBeInTheDocument();
});

it('names the system alone without a firmware, and neither when the TV does not tell', () => {
  const details = (version: SystemVersion | null) => reportDetails(getPlatform(), version).webos;
  expect(details({ sdkVersion: '11.2.0', firmwareVersion: null })).toBe('11.2.0');
  expect(details(null)).toBeNull();
});

it('lists the recorded failures with the newest first, and says so when there are none', async () => {
  const { unmount } = renderWithSilo(<FailureLogRow />);
  await pressKey(KEY.enter);
  expect(screen.getByRole('dialog', { name: 'Error log' })).toHaveTextContent(
    'Nothing has gone wrong so far.',
  );
  unmount();

  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 20, 9, 5) });
  recordFailure('error', new Error('first'));
  vi.setSystemTime(new Date(2026, 11, 21, 15, 26));
  recordFailure('render', new TypeError('second'));
  vi.useRealTimers();
  renderWithSilo(<FailureLogRow />);
  expect(screen.getByTestId('settings-log')).toHaveTextContent('Entries: 2');
  await pressKey(KEY.enter);
  expect(screen.getByTestId('synopsis-full').textContent).toBe(
    `Dec 21, 2026 · 3:26 PM · ${__APP_VERSION__}\nTypeError: second\n\n` +
      `Dec 20, 2026 · 9:05 AM · ${__APP_VERSION__}\nError: first`,
  );
});
