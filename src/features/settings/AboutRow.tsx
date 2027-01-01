import { useState } from 'react';
import { useBackHandler } from '../../app/nav';
import { Button } from '../../app/ui';
import { useLanguage, useT } from '../../i18n';
import { formatCalendarDate } from '../../i18n/dates';
import { QrCode } from '../auth/SignInScreen';
import { SynopsisDialog } from '../detail/SynopsisDialog';
import { useProfileSetting } from './profileSettings';
import { OverScreen } from './settingsRows';
import tmdbLogo from './tmdb.svg';

/** TMDB prescribes these words, so they are no translation key and stay English everywhere. */
const TMDB_NOTICE =
  'This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.';

const SOURCE_URL = 'https://github.com/Thazzr/chute';

/** What Chute is, where its source is, and whose work it includes. */
export function AboutRow() {
  const t = useT();
  const lang = useLanguage();
  const dateFormat = useProfileSetting('ui.date_format').value;
  const nightly = /\+nightly\.(\d{4})(\d\d)(\d\d)\.(\w+)$/.exec(__APP_BUILD__);
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="settings-about-info">
        <div className="settings-about-details">
          <p className="settings-about-version">
            Chute {__APP_VERSION__}
            {nightly ? (
              <span className="settings-hint settings-about-nightly">
                {t('settings.about.nightly', {
                  date: formatCalendarDate(
                    {
                      year: Number(nightly[1]),
                      month: Number(nightly[2]),
                      day: Number(nightly[3]),
                    },
                    'medium',
                    lang,
                    dateFormat,
                  ),
                  commit: nightly[4]!,
                })}
              </span>
            ) : null}
          </p>
          <p className="settings-hint settings-about-text">
            {t('settings.about.license')}: MPL-2.0
          </p>
          <p className="settings-hint settings-about-text">
            {t('settings.about.source')}: {SOURCE_URL}
          </p>
        </div>
        <QrCode value={SOURCE_URL} label={t('settings.about.qrLabel')} />
      </div>
      <div className="settings-about-attribution">
        <img className="settings-about-tmdb" src={tmdbLogo} alt="TMDB" />
        <p className="settings-hint settings-about-text">{t('settings.about.tmdb')}</p>
        <p className="settings-hint settings-about-text" lang="en">
          {TMDB_NOTICE}
        </p>
      </div>
      <div className="settings-row">
        <Button
          focusKey="settings-about"
          className="settings-link"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          {t('settings.about.notices')}
        </Button>
      </div>
      {open ? (
        <OverScreen>
          <NoticesDialog onClose={() => setOpen(false)} />
        </OverScreen>
      ) : null}
    </>
  );
}

function NoticesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  useBackHandler(onClose);
  return (
    <SynopsisDialog
      title={t('settings.about.notices')}
      text={<span className="settings-about-notice-text">{__THIRD_PARTY_NOTICES__}</span>}
      onClose={onClose}
    />
  );
}
