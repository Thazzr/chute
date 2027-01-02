import { useState, type CSSProperties } from 'react';
import {
  Building2,
  Check,
  Clock,
  Film,
  Globe,
  LayoutTemplate,
  Languages,
  Monitor,
  Shield,
  Subtitles,
  Tv,
  Users,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { useLanguage, useT } from '../../i18n';
import {
  BADGE_POSITIONS,
  cardBadges,
  channelsOf,
  pictureSteps,
  takesBlackText,
  type Badge,
  type BadgeGlyph,
  type BadgeItem,
  type BadgePicture,
  type BadgePosition,
} from './badges';
import type { CatalogItem } from './cardInfo';
import { useCardBadgePrefs } from './CardPrefs';

const GLYPH_ICONS: Record<BadgeGlyph, LucideIcon> = {
  monitor: Monitor,
  volume: Volume2,
  film: Film,
  layout: LayoutTemplate,
  languages: Languages,
  subtitles: Subtitles,
  shield: Shield,
  users: Users,
  clock: Clock,
  globe: Globe,
  building: Building2,
  tv: Tv,
  check: Check,
};

/**
 * The profile's overlay badges on a card's art: stacks in the corners and rails on the edges, drawn
 * in the style the profile chose. Decoration only: not focusable and hidden from assistive
 * technology. What the picture has no room for is left out whole (media.css): the foot stays, the
 * last badge of a rail or of the top stack goes first. `raised` lifts the badges above the progress
 * bar; `without` leaves positions to something else on the card (the marker at the foot of a box
 * set's current film).
 */
export function CardBadges({
  item,
  raised = false,
  without,
}: {
  item: BadgeItem;
  raised?: boolean;
  without?: readonly BadgePosition[];
}) {
  const t = useT();
  const lang = useLanguage();
  const prefs = useCardBadgePrefs();
  if (prefs === null) return null;
  const badges = cardBadges(item, prefs, { t, lang });
  without?.forEach((position) => (badges[position] = []));
  if (BADGE_POSITIONS.every((position) => badges[position].length === 0)) return null;
  const stack = (position: BadgePosition) =>
    badges[position].length > 0 ? (
      <span className={`badge-stack badge-stack-${position}`}>
        {badges[position].map((badge) => (
          <CardBadge
            key={badge.id}
            badge={badge}
            steps={pictureSteps(position, badges[position])}
          />
        ))}
      </span>
    ) : null;
  // How far the corners reach, for the rails between them (media.css).
  const heightOf = (position: BadgePosition) =>
    badges[position].reduce(
      (sum, { replacement }) => sum + (replacement ? pictureSteps(position, badges[position]) : 1),
      0,
    );
  const reach = {
    '--badges-top': heightOf('top-left'),
    '--badges-foot': Math.max(heightOf('bottom-left'), heightOf('bottom-right')),
  } as CSSProperties;
  return (
    <span
      className={`card-badges${raised ? ' card-badges-raised' : ''}`}
      data-badge-style={prefs.style.id}
      style={reach}
      aria-hidden="true"
    >
      {stack('top-left')}
      <span className="badge-foot">
        {stack('bottom-left')}
        {stack('bottom-right')}
      </span>
      <span className="badge-rails">
        {stack('left-edge')}
        {stack('right-edge')}
      </span>
    </span>
  );
}

/** A badge's accent and the text that reads on it, as the channels that media.css puts an alpha to. */
const colours = (accent: string) =>
  ({
    '--badge-accent': channelsOf(accent).join(', '),
    '--badge-ink': takesBlackText(accent) ? '#000000' : '#ffffff',
  }) as CSSProperties;

/** One badge. A picture that does not load gives way to what the badge shows without it. */
function CardBadge({ badge, steps }: { badge: Badge; steps: number }) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const usable = (picture: BadgePicture | undefined) =>
    picture && !failed.includes(picture.url) ? picture : undefined;
  const image = (picture: BadgePicture, className: string) => (
    <img
      className={className}
      src={picture.url}
      alt=""
      decoding="async"
      style={{ '--picture-ratio': picture.ratio } as CSSProperties}
      onError={() => setFailed((urls) => [...urls, picture.url])}
    />
  );
  const replacement = usable(badge.replacement);
  if (replacement) {
    return (
      <span
        className="badge-replaced"
        data-testid="card-badge"
        data-badge={badge.id}
        style={{ '--picture-steps': steps } as CSSProperties}
      >
        {image(replacement, 'badge-replacement')}
      </span>
    );
  }
  const picture = usable(badge.picture);
  return (
    <span
      className={`badge${badge.accent ? ' badge-accented' : ''}`}
      data-testid="card-badge"
      data-badge={badge.id}
      style={badge.accent ? colours(badge.accent) : undefined}
    >
      <span className={`badge-body${picture || badge.source ? ' badge-body-pictured' : ''}`}>
        {picture ? (
          image(picture, 'badge-glyph badge-picture')
        ) : badge.source ? (
          <span className="badge-chip">
            <span className="badge-text">{badge.source}</span>
          </span>
        ) : badge.glyph ? (
          <GlyphIcon glyph={badge.glyph} />
        ) : null}
        <span className="badge-text">
          {((picture || badge.source) && badge.score) || badge.text}
        </span>
      </span>
    </span>
  );
}

function GlyphIcon({ glyph }: { glyph: BadgeGlyph }) {
  const Icon = GLYPH_ICONS[glyph];
  return <Icon className="badge-glyph" data-glyph={glyph} size={20} aria-hidden="true" />;
}

/** The watch state an item's card shows: nothing for an item without watch data. */
export function ItemWatchStatus({ item }: { item: CatalogItem }) {
  const state = item.user_state;
  if (!state) return null;
  return (
    <WatchStatus
      played={state.played}
      watchedCount={state.watched_count}
      unplayedCount={state.unplayed_count}
    />
  );
}

/**
 * The watch state in the top-right corner of a card, whether or not badges are on: a green check
 * for something watched, or a dark disc with the episodes a started series or season has left. An
 * untouched series shows nothing.
 */
export function WatchStatus({
  played,
  watchedCount,
  unplayedCount,
}: {
  played: boolean;
  watchedCount?: number;
  unplayedCount?: number;
}) {
  const t = useT();
  if (played) {
    return (
      <span
        className="watch-status watch-status-done"
        data-testid="watch-status-done"
        role="img"
        aria-label={t('detail.watched')}
      >
        <Check size={26} strokeWidth={3.25} aria-hidden="true" />
      </span>
    );
  }
  const left = (watchedCount ?? 0) > 0 ? (unplayedCount ?? 0) : 0;
  if (left <= 0) return null;
  return (
    <span
      className="watch-status watch-status-left"
      data-testid="watch-status-left"
      role="img"
      aria-label={left === 1 ? t('card.episodeLeftOne') : t('card.episodesLeft', { count: left })}
    >
      {left}
    </span>
  );
}
