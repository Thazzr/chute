import { useEffect, useLayoutEffect, type ReactNode } from 'react';
import { detectLanguage, translate, useT, type Translate } from '../../i18n';
import { getPlatform } from '../../platform';
import { releaseBootView } from '../bootView';
import { Button, Screen } from '../ui';

function FailureMessage({ t, children }: { t: Translate; children: ReactNode }) {
  return (
    <Screen title={t('failure.title')} testId="failure">
      <div role="alert">
        <p className="error">{t('failure.message')}</p>
        <div className="form-actions">{children}</div>
      </div>
    </Screen>
  );
}

/** In place of a screen that threw; the navigator draws it. `onBack` only with a screen below. */
export function FailedScreen({ onRetry, onBack }: { onRetry: () => void; onBack?: () => void }) {
  const t = useT();
  return (
    <FailureMessage t={t}>
      <Button focusKey="failure-retry" onClick={onRetry}>
        {t('common.retry')}
      </Button>
      {onBack ? (
        <Button focusKey="failure-back" onClick={onBack}>
          {t('failure.back')}
        </Button>
      ) : null}
    </FailureMessage>
  );
}

/**
 * In place of the whole app. No provider and no navigator is alive around it: it speaks the TV's
 * language, because the profile's left with the screens, and its one button is a plain one that
 * holds the DOM focus.
 */
export function FailedApp() {
  const lang = detectLanguage(navigator.language);
  // The app may have failed before its first commit, which is what takes the boot view away.
  useLayoutEffect(releaseBootView, []);
  // Back is the navigator's elsewhere. Its exit popup is gone with it, so Back closes the app at once.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (getPlatform().mapKey(e) === 'back') getPlatform().exitApp();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const restart = () => location.reload();
  return (
    <FailureMessage t={(key) => translate(lang, key)}>
      <button
        type="button"
        className="btn"
        autoFocus
        onClick={restart}
        // The spatial navigation's service still swallows OK, so the browser makes no click of it.
        onKeyDown={(e) => {
          if (getPlatform().mapKey(e.nativeEvent) === 'enter') restart();
        }}
      >
        {translate(lang, 'failure.restart')}
      </button>
    </FailureMessage>
  );
}
