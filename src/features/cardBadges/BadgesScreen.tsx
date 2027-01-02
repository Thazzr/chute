import { useEffect, useLayoutEffect, useState } from 'react';
import type { components } from '../../api/generated/schema';
import {
  FocusGroup,
  Focusable,
  FocusTrackerContext,
  getCurrentFocusKey,
  moveFocusTo,
  setFocus,
  type ArrowHandler,
} from '../../app/nav';
import { Button, Screen } from '../../app/ui';
import { useT } from '../../i18n';
import { coveredBy, type BadgeItem, type BadgeStyleId } from '../../ui/media/badges';
import { CardBadges } from '../../ui/media/CardBadges';
import { useCardBadgePrefs } from '../../ui/media/CardPrefs';
import { keepAtOrigin } from '../../ui/media/scroll';
import { useTextScale } from '../../ui/textScale';
import { ChoiceDialog } from '../detail/ChoiceDialog';
import { useRowScroll } from '../settings/rowScroll';
import { PillRow, SaveFailed } from '../settings/settingsRows';
import { useBadgeChoices } from './choices';

type Definition = components['schemas']['CustomOverlayDefinition'];

const LIST_KEY = 'badges-list';
const STYLE_KEY = 'badges-style';
const RESET_KEY = 'badges-reset';
const badgeKey = (id: string) => `badges-${id}`;

/**
 * The page that gives the badges on posters their style and turns single ones on and off, for the
 * profile. The sample cards draw what applies now. `onOff`: the badges as a whole are off now, and
 * there is nothing left to choose.
 */
export function BadgesScreen({ onOff }: { onOff: () => void }) {
  const t = useT();
  const prefs = useCardBadgePrefs();
  const choices = useBadgeChoices();
  const { styles, style, offered, serverBadges, stored, failed } = choices;
  const { innerRef, offset, reveal } = useRowScroll();
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (prefs === null) onOff();
  }, [prefs, onOff]);

  // The page opens on the style in effect, not on the first pill.
  useEffect(() => void setFocus(STYLE_KEY), []);

  // The reset button goes with what it has removed. An effect of this page, not the button's own
  // cleanup: that runs before the row of styles knows the pill it marks now.
  useEffect(() => {
    if (!stored && getCurrentFocusKey() === RESET_KEY) void setFocus(STYLE_KEY);
  }, [stored]);

  // What is drawn anew can move the focused row: a line under one above it, the ratings that the
  // server shows, or another text size.
  useTextScale();
  useLayoutEffect(() => reveal(getCurrentFocusKey()));

  if (prefs === null) return null;

  const badges = [
    ...offered.map(({ id, group }) => {
      const on = prefs.items[id]!.enabled;
      const combined = on ? coveredBy(id, prefs) : undefined;
      return {
        id,
        group,
        name: t(`badges.${id}.name`),
        note: combined
          ? t('badges.covered', { badge: t(`badges.${combined}.name`) })
          : t(`badges.${id}.hint`),
        on,
        onToggle: () => choices.toggle(id),
      };
    }),
    ...serverBadges.map(({ definition: { id, name, description }, enabled }) => ({
      id,
      group: 'server' as const,
      name,
      note: description,
      on: enabled,
      onToggle: () => choices.toggleServerBadge(id),
    })),
  ];
  const carried = serverBadges.map(({ definition }) => sampleEntry(definition));

  // Every press is decided here, but the walk along the styles. The reset stands beside the list,
  // above its first row.
  const onArrow: ArrowHandler = (direction, fromKey) => {
    if (fromKey === RESET_KEY) {
      if (direction === 'left' || direction === 'down') moveFocusTo(LIST_KEY);
      return true;
    }
    const rows = [STYLE_KEY, ...badges.map(({ id }) => badgeKey(id))];
    // A pill of the styles is no row itself: it belongs to the first.
    const next = Math.max(0, rows.indexOf(fromKey)) + (direction === 'down' ? 1 : -1);
    if (direction === 'right' || (direction === 'up' && next < 0)) moveFocusTo(RESET_KEY);
    else if (direction !== 'left' && next < rows.length) moveFocusTo(rows[next]!);
    return true;
  };

  return (
    <Screen title={t('badges.title')} testId="badges-screen" className="badge-choices">
      <FocusGroup focusKey="badges-page" className="badge-page" onArrow={onArrow}>
        <FocusTrackerContext.Provider value={reveal}>
          <FocusGroup
            focusKey={LIST_KEY}
            className="settings-pane"
            // Focus can scroll an overflow-hidden box on its own; the transform is the only scroll.
            onScroll={keepAtOrigin}
            data-transform-scrolled="page"
            data-testid={LIST_KEY}
          >
            <div
              ref={innerRef}
              className="settings-rows"
              style={{ transform: `translateY(${-offset}px)` }}
            >
              <div className="settings-row">
                <PillRow<BadgeStyleId>
                  id={STYLE_KEY}
                  title={t('badges.style')}
                  scope={null}
                  choices={styles.map(({ id }) => ({ value: id, label: t(`badges.style.${id}`) }))}
                  selected={style}
                  onPick={choices.pickStyle}
                  failed={failed === 'style'}
                />
              </div>
              {badges.map(({ id, group, name, note, on, onToggle }, index) => (
                <div key={id} className="settings-row arrange-item">
                  {group === badges[index - 1]?.group ? null : (
                    <h2 className="settings-group">{t(`badges.group.${group}`)}</h2>
                  )}
                  <Focusable
                    focusKey={badgeKey(id)}
                    className="btn arrange-surface"
                    role="switch"
                    aria-checked={on}
                    data-testid={badgeKey(id)}
                    onClick={onToggle}
                  >
                    <span className="arrange-text">
                      {name}
                      {note ? <span className="arrange-notes">{note}</span> : null}
                    </span>
                    <span className="subtitle-switch" data-on={on} aria-hidden="true" />
                  </Focusable>
                  {failed === id ? <SaveFailed /> : null}
                </div>
              ))}
            </div>
          </FocusGroup>
        </FocusTrackerContext.Provider>
        <div className="badge-side">
          <div className="badge-reset">
            {stored ? (
              <>
                <div className="settings-choices">
                  <Button
                    focusKey={RESET_KEY}
                    className="choice settings-pill"
                    data-testid={RESET_KEY}
                    onClick={() => setAsking(true)}
                  >
                    {t('badges.reset')}
                  </Button>
                </div>
                {failed === 'reset' ? <SaveFailed /> : null}
              </>
            ) : null}
          </div>
          <div className="badge-samples" data-testid="badges-samples" aria-hidden="true">
            <SampleCard kind="movie" item={{ ...SAMPLE_MOVIE, custom_overlays: carried }} />
            <SampleCard kind="series" item={{ ...SAMPLE_SERIES, custom_overlays: carried }} />
          </div>
        </div>
      </FocusGroup>
      {asking ? (
        <ChoiceDialog
          testId="badges-reset-dialog"
          label={t('badges.reset.title')}
          title={t('badges.reset.title')}
          description={t('badges.reset.text')}
          choices={[
            // It opens on the answer that changes nothing.
            {
              key: 'badges-reset-keep',
              label: t('badges.reset.keep'),
              onSelect: () => setAsking(false),
            },
            {
              key: 'badges-reset-confirm',
              label: t('badges.reset'),
              onSelect: () => {
                setAsking(false);
                choices.reset();
              },
            },
          ]}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </Screen>
  );
}

/**
 * Two invented titles. A corner has room for three badges, so each holds back some of the data: a
 * badge that is added to the usual ones shows on one of them.
 */
const SAMPLE_MOVIE: BadgeItem = {
  overlay_summary: {
    resolution: '2160p',
    hdr: 'DV HDR10',
    audio: 'Atmos',
    container: 'MKV',
    aspect_ratio: '2.39:1',
    release_type: 'REMUX',
    edition: 'Extended',
    multi_audio: true,
  },
  rating_imdb: 8.1,
  rating_tmdb: 7.9,
  rating_rt_critic: 93,
  rating_rt_audience: 88,
  content_rating: 'PG-13',
  advisory_age: 13,
  year: 2024,
  runtime: 118,
  original_language: 'en',
  studios: ['Example Pictures'],
};
const SAMPLE_SERIES: BadgeItem = {
  overlay_summary: {
    resolution: '1080p',
    audio_channels: '5.1',
    video_codec: 'H.265',
    container: 'MKV',
    multi_sub: true,
  },
  rating_imdb: 8.4,
  rating_tmdb: 8.2,
  rating_rt_critic: 90,
  rating_rt_audience: 85,
  content_rating: 'TV-14',
  year: 2023,
  runtime: 52,
  original_language: 'ja',
  networks: ['Example TV'],
  show_status: 'returning',
  availability: { have: 2, total: 3 },
};

/**
 * What a title says of a badge of the server: its rank, or a value where the badge has nothing of
 * its own to show.
 */
const sampleEntry = ({ id, label, label_mode, image, value_images, name }: Definition) => ({
  id,
  ...(label_mode === 'rank'
    ? { rank: 1 }
    : label || image
      ? {}
      : { value: Object.keys(value_images ?? {})[0] ?? name }),
});

/** A poster as the grids draw it, with a plain surface for the picture. */
function SampleCard({ kind, item }: { kind: 'movie' | 'series'; item: BadgeItem }) {
  const t = useT();
  return (
    <div className="card card-grid" data-testid={`badges-sample-${kind}`}>
      <span className="card-art">
        <span className={`art badge-sample-${kind}`} />
        <CardBadges item={item} />
      </span>
      <span className="card-caption">
        <span className="card-title">{t(`badges.sample.${kind}`)}</span>
      </span>
    </div>
  );
}
