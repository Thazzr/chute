import { useEffect, useState } from 'react';
import { readFailures, type Failure } from '../../app/failure/record';
import { FocusGroup, Focusable, setFocus, useBackHandler, useReturnFocus } from '../../app/nav';
import { Button } from '../../app/ui';
import { useLanguage, useT } from '../../i18n';
import { formatWallClock } from '../../i18n/clock';
import { formatCalendarDate } from '../../i18n/dates';
import { getPlatform, type SystemVersion } from '../../platform';
import { QrCode } from '../auth/SignInScreen';
import { SynopsisDialog } from '../detail/SynopsisDialog';
import { useProfileSetting } from './profileSettings';
import { REPORT_FIELDS, reportDetails, reportUrl } from './report';
import { OverScreen } from './settingsRows';

export const REPORT_KEY = 'settings-report';
export const FAILURE_LOG_KEY = 'settings-log';
const CLOSE_KEY = 'report-close';

/** "Report a problem": a QR code to the bug form, for the phone, since a TV is no place to write one. */
export function ReportRow() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        focusKey={REPORT_KEY}
        className="settings-link"
        data-testid={REPORT_KEY}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {t('settings.report.title')}
      </Button>
      <p className="settings-hint">{t('settings.report.hint')}</p>
      {open ? (
        <OverScreen>
          <ReportDialog onClose={() => setOpen(false)} />
        </OverScreen>
      ) : null}
    </>
  );
}

function ReportDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  useBackHandler(onClose);
  useReturnFocus();
  useEffect(() => {
    void setFocus(CLOSE_KEY);
  }, []);
  const [version, setVersion] = useState<SystemVersion | null>(null);
  useEffect(() => {
    void getPlatform().readSystemVersion().then(setVersion);
  }, []);
  const details = reportDetails(getPlatform(), version);
  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey="report-dialog"
        boundary
        autoRestoreFocus={false}
        className="dialog dialog-report"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-dialog-title"
        data-testid="report-dialog"
      >
        <h2 id="report-dialog-title">{t('settings.report.title')}</h2>
        <div className="report">
          <div>
            <p>{t('settings.report.scan')}</p>
            {REPORT_FIELDS.map((field) => {
              const value = details[field];
              return value ? <p key={field}>{t(`settings.report.${field}`, { value })}</p> : null;
            })}
            <p className="note">{t('settings.report.nothingElse')}</p>
          </div>
          <QrCode value={reportUrl(details)} label={t('settings.report.qrLabel')} />
        </div>
        <div className="dialog-actions">
          <Focusable focusKey={CLOSE_KEY} className="btn" onClick={onClose}>
            {t('detail.close')}
          </Focusable>
        </div>
      </FocusGroup>
    </div>
  );
}

/** The failures recorded on this TV, to read with the remote. */
export function FailureLogRow() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const failures = readFailures();
  return (
    <>
      <Button
        focusKey={FAILURE_LOG_KEY}
        className="settings-link"
        data-testid={FAILURE_LOG_KEY}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span>{t('settings.log.title')}</span>
        <span className="settings-link-value">
          {t('settings.log.count', { count: failures.length })}
        </span>
      </Button>
      <p className="settings-hint">{t('settings.log.hint')}</p>
      {open ? (
        <OverScreen>
          <FailureLogDialog failures={failures} onClose={() => setOpen(false)} />
        </OverScreen>
      ) : null}
    </>
  );
}

function FailureLogDialog({
  failures,
  onClose,
}: {
  failures: readonly Failure[];
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const dateFormat = useProfileSetting('ui.date_format').value;
  const timeFormat = useProfileSetting('ui.time_format').value;
  useBackHandler(onClose);
  const entry = ({ at, version, name, message }: Failure) => {
    const time = new Date(at);
    const date = formatCalendarDate(
      { year: time.getFullYear(), month: time.getMonth() + 1, day: time.getDate() },
      'medium',
      lang,
      dateFormat,
    );
    return `${date} · ${formatWallClock(time, timeFormat, lang)} · ${version}\n${name}: ${message}`;
  };
  return (
    <SynopsisDialog
      title={t('settings.log.title')}
      text={[...failures].reverse().map(entry).join('\n\n') || t('settings.log.empty')}
      onClose={onClose}
    />
  );
}
