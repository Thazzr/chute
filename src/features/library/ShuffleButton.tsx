import { Shuffle } from 'lucide-react';
import { Focusable } from '../../app/nav';
import { useT } from '../../i18n';

/** The focus key of Shuffle in the head of a library or a collection. */
export const SHUFFLE_KEY = 'library-shuffle';

/** Shuffle in the head of a page that lists titles (its row is a `library-head-row`). */
export function ShuffleButton({ onStart }: { onStart: () => void }) {
  const t = useT();
  return (
    <Focusable
      focusKey={SHUFFLE_KEY}
      className="btn lib-tool library-shuffle"
      aria-label={t('player.shuffle.start')}
      onClick={onStart}
    >
      <Shuffle className="lib-tool-icon" size={26} />
      <span className="library-shuffle-name">{t('player.shuffle.start')}</span>
    </Focusable>
  );
}
