import { useT } from '../../i18n';
import { Dialog, Focusable } from '../nav';

/**
 * "Open {name} automatically next time?" over the first screen after the picker. Yes makes the
 * profile at launch Automatic; No (or Back) keeps asking every time. Closing puts the focus back
 * where it was, or on `fallbackFocusKey`.
 */
export function LaunchOfferDialog({
  name,
  fallbackFocusKey,
  onAnswer,
}: {
  name: string;
  fallbackFocusKey: string;
  onAnswer: (automatic: boolean) => void;
}) {
  const t = useT();
  return (
    <Dialog
      name="launch-offer"
      title={t('launch.offer.title', { name })}
      first="launch-offer-yes"
      fallbackKeys={[fallbackFocusKey]}
    >
      <p className="note">{t('launch.offer.hint')}</p>
      <div className="dialog-actions">
        <Focusable focusKey="launch-offer-yes" className="btn" onClick={() => onAnswer(true)}>
          {t('launch.offer.yes')}
        </Focusable>
        <Focusable focusKey="launch-offer-no" className="btn" onClick={() => onAnswer(false)}>
          {t('launch.offer.no')}
        </Focusable>
      </div>
    </Dialog>
  );
}
