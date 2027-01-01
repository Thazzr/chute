import { useState } from 'react';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { useSectionTitle } from '../../i18n/sectionTitle';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { canBeFeatured } from '../home/featured';
import { OverScreen, SaveFailed } from '../settings/settingsRows';
import type { SectionRow } from './onNow';

export const BANNER_KEY = 'arrange-banner';
const choiceKey = (id: string | undefined) => `${BANNER_KEY}-${id ?? 'none'}`;

/** The page's banner: its title, and the button that opens the choice among the shown rows that can be one. */
export function BannerRow({
  shown,
  banner,
  busy,
  failed,
  onPick,
}: {
  /** The rows that are not hidden. */
  shown: readonly SectionRow[];
  banner: SectionRow | undefined;
  /** The button can do nothing now: a write runs, or a row is carried. */
  busy: boolean;
  failed: boolean;
  /** Another row than the banner was chosen, or none. */
  onPick: (id: string | undefined) => void;
}) {
  const t = useT();
  const titleOf = useSectionTitle();
  const [open, setOpen] = useState(false);
  const choice = (id: string | undefined, label: string) => ({
    key: choiceKey(id),
    label,
    checked: id === banner?.id,
    onSelect: () => {
      setOpen(false);
      if (id !== banner?.id) onPick(id);
    },
  });
  return (
    <div className="settings-row arrange-banner">
      <div className="arrange-row">
        <div className="arrange-text">
          <p className="settings-name" id={`${BANNER_KEY}-label`}>
            {t('settings.homeRows.featured')}
          </p>
          <p className="settings-hint arrange-title" data-testid={`${BANNER_KEY}-title`}>
            {banner ? titleOf(banner) : t('settings.homeRows.banner.none')}
          </p>
        </div>
        <div className="settings-choices">
          <Button
            focusKey={BANNER_KEY}
            className="choice settings-pill"
            data-testid={BANNER_KEY}
            aria-haspopup="dialog"
            aria-describedby={`${BANNER_KEY}-label`}
            aria-disabled={busy}
            onClick={() => {
              if (!busy) setOpen(true);
            }}
          >
            {t('settings.homeRows.banner.change')}
          </Button>
        </div>
      </div>
      {failed ? <SaveFailed /> : null}
      {open ? (
        <OverScreen>
          <ChoiceDialog
            testId="arrange-banner-dialog"
            label={t('settings.homeRows.featured')}
            title={t('settings.homeRows.featured')}
            choices={[
              choice(undefined, t('settings.homeRows.banner.off')),
              ...shown.filter(canBeFeatured).map((row) => choice(row.id, titleOf(row))),
            ]}
            initialKey={choiceKey(banner?.id)}
            onClose={() => setOpen(false)}
          />
        </OverScreen>
      ) : null}
    </div>
  );
}

/** A stand-in for the row while the page loads, from its classes and its labels. */
export function BannerRowSkeleton() {
  const t = useT();
  return (
    <div className="settings-row arrange-banner skeleton" aria-hidden="true">
      <div className="arrange-row">
        <div className="arrange-text">
          <p className="settings-name">{t('settings.homeRows.featured')}</p>
          <p className="settings-hint">
            <span className="skeleton-line skeleton-line-text" />
          </p>
        </div>
        <div className="settings-choices">
          <span className="btn choice">{t('settings.homeRows.banner.change')}</span>
        </div>
      </div>
    </div>
  );
}
