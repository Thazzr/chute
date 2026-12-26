import { useState } from 'react';
import { Sparkles, StepForward } from 'lucide-react';
import { FocusGroup } from '../../app/nav';
import { Button, Screen } from '../../app/ui';
import { useT } from '../../i18n';
import { useTasteProfile } from '../forYou/queries';
import type { WatchTonightMode } from './queries';
import type { WatchTonightMemory } from './watchTonightMemory';

const MAX_GENRES = 8;

/** The genres the profile likes best, to narrow "Something new" to; nothing when none are known. */
function GenrePills({ memory }: { memory: WatchTonightMemory }) {
  const t = useT();
  const genres = useTasteProfile().data?.top_genres.slice(0, MAX_GENRES) ?? [];
  const [chosen, setChosen] = useState(memory.genres);
  if (genres.length === 0) return null;
  const toggle = (genre: string) => {
    const next = chosen.includes(genre)
      ? chosen.filter((other) => other !== genre)
      : [...chosen, genre];
    memory.chooseGenres(next);
    setChosen(next);
  };
  return (
    <>
      <p className="mood-genres-label">{t('watchTonight.genres')}</p>
      <FocusGroup
        focusKey="mood-genres"
        enterable
        className="lib-pills mood-genres"
        role="group"
        aria-label={t('watchTonight.genres')}
        data-testid="mood-genres"
      >
        {genres.map((genre) => {
          const on = chosen.includes(genre);
          return (
            <Button
              key={genre}
              focusKey={`mood-genre:${genre}`}
              className={on ? 'lib-pill selected' : 'lib-pill'}
              aria-pressed={on}
              onClick={() => toggle(genre)}
            >
              {genre}
            </Button>
          );
        })}
      </FocusGroup>
    </>
  );
}

/**
 * The first step of Watch Tonight: what the viewer is in the mood for. Every choice starts afresh,
 * at the first of newly read suggestions.
 */
export function MoodScreen({
  memory,
  onChoose,
}: {
  memory: WatchTonightMemory;
  onChoose: (mode: WatchTonightMode) => void;
}) {
  const t = useT();
  const choose = (mode: WatchTonightMode) => {
    memory.startOver();
    onChoose(mode);
  };
  return (
    <Screen title={t('watchTonight.question')} testId="watch-tonight-mood" className="mood">
      {/* A group remembers its focus: Up from the genres returns to the card the viewer left. */}
      <FocusGroup focusKey="mood-choices" enterable className="mood-choices">
        <Button focusKey="mood-continue" className="mood-choice" onClick={() => choose('continue')}>
          <StepForward size={56} aria-hidden="true" />
          {t('watchTonight.continue')}
        </Button>
        <Button focusKey="mood-discover" className="mood-choice" onClick={() => choose('discover')}>
          <Sparkles size={56} aria-hidden="true" />
          {t('watchTonight.discover')}
        </Button>
      </FocusGroup>
      <GenrePills memory={memory} />
    </Screen>
  );
}
