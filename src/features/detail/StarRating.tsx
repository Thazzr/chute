import { Star } from 'lucide-react';
import { Button } from '../../app/ui';
import { useLanguage, useT } from '../../i18n';

export const RATING_KEY = 'detail-rating';
export const MAX_STARS = 5;
/** The server's scale: two points per star, so an odd score ends in a half star. */
export const MAX_SCORE = MAX_STARS * 2;

/** How much of star `index` (0-based) a score fills: all, its left half, or none. */
function starFill(score: number, index: number): 'full' | 'half' | 'empty' {
  const points = score - index * 2;
  return points >= 2 ? 'full' : points === 1 ? 'half' : 'empty';
}

/**
 * The star rating of a title: five stars in one button, so the group is the focus target. The
 * value is the server's score, 1 to 10, two points per star; an odd score ends in a half star.
 * OK starts picking (the action row's arrow handler then steps `picking` by one point, half a
 * star, with Left and Right and the stars follow); the pointer saves the whole star it clicks.
 */
export function StarRating({
  value,
  picking,
  onFocused,
  onPress,
  onPickStar,
  onBlur,
}: {
  /** The saved score, 1 to 10, or null for none. */
  value: number | null;
  /** The score being picked (1 to 10), or null outside picking: then `value` is drawn. */
  picking: number | null;
  onFocused: () => void;
  /** OK (or any click that is not on a star). */
  onPress: () => void;
  /** A pointer click on star `n`. */
  onPickStar: (n: number) => void;
  /** The focus left the group: picking ends. */
  onBlur: () => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const current = picking ?? value;
  const shown = current ?? 0;
  // The label says what the stars show, so each pick step is announced and OK saves what was heard.
  // A score above 10 should not come from the server; the stars cap themselves, the label is clamped.
  const stars = Math.min(MAX_SCORE, shown) / 2;
  const label =
    current === null
      ? t('detail.rating')
      : stars === 1
        ? t('detail.ratingOne')
        : t('detail.ratingMany', {
            n: new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(stars),
          });
  return (
    <Button
      focusKey={RATING_KEY}
      className="detail-pill detail-stars"
      aria-label={label}
      data-picking={picking !== null}
      onFocused={onFocused}
      onBlur={onBlur}
      onClick={(event) => {
        const star = (event.target as Element).closest('[data-star]')?.getAttribute('data-star');
        // The remote's OK clicks the button itself; the pointer clicks a star.
        if (star) onPickStar(Number(star));
        else onPress();
      }}
    >
      {Array.from({ length: MAX_STARS }, (_, index) => (
        // The outline stays put; a filled copy lies over it, cut to its left half for a half star.
        <span
          key={index}
          aria-hidden="true"
          data-star={index + 1}
          data-fill={starFill(shown, index)}
          className="detail-star"
        >
          <Star size={36} strokeWidth={1.5} className="detail-star-outline" />
          <Star size={36} strokeWidth={1.5} className="detail-star-fill" />
        </span>
      ))}
    </Button>
  );
}
