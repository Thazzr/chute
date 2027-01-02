import { useState } from 'react';
import { useT } from '../../i18n';
import { ChoiceDialog, type Choice } from '../detail/ChoiceDialog';
import type { RequestDetail, RequestSeason } from './queries';
import {
  choosable,
  latest,
  numbersOf,
  preselected,
  seasonFacts,
  seasonRanges,
  seasonsToSend,
  seasonTag,
  upcoming,
} from './seasonChoice';

const seasonKey = (number: number) => `request-season:${number}`;

/**
 * Which seasons of a series to ask for. It opens with those that have aired and are missing, and the
 * button over the list says what OK on it will ask for.
 */
export function SeasonChoiceDialog({
  title,
  seasons,
  sending,
  onSend,
  onClose,
}: {
  title: RequestDetail;
  /** The series' seasons in ascending order. */
  seasons: readonly RequestSeason[];
  /** A request is on its way, and the button says that instead. */
  sending: boolean;
  /** Gets the season numbers, or undefined when the server is to choose. */
  onSend: (seasons: number[] | undefined) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [picked, setPicked] = useState(() => numbersOf(preselected(seasons)));
  const open = numbersOf(seasons.filter(choosable));
  const [first] = open;
  // A request that failed has the seasons read again: one can be asked for by someone else by then.
  const chosen = open.filter((number) => picked.includes(number));
  const toSend = seasonsToSend(seasons, chosen, title.availability === 'available');
  const nothing = toSend?.length === 0;

  const choices: Choice[] = [];
  if (open.length > 1) {
    const all = chosen.length === open.length;
    choices.push({
      key: 'request-seasons-all',
      label: t('requests.seasons.all'),
      checked: all,
      onSelect: () => setPicked(all ? [] : open),
    });
    const newest = latest(seasons);
    if (newest) {
      choices.push({
        key: 'request-seasons-latest',
        label: t('requests.seasons.latest'),
        onSelect: () => setPicked([newest.season_number]),
      });
    }
    const coming = numbersOf(upcoming(seasons));
    if (coming.length > 0) {
      choices.push({
        key: 'request-seasons-upcoming',
        label: t('requests.seasons.upcoming'),
        onSelect: () => setPicked(coming),
      });
    }
  }
  for (const season of seasons) {
    const { season_number: number } = season;
    const tag = seasonTag(season);
    const checked = chosen.includes(number);
    choices.push({
      key: seasonKey(number),
      label: t('detail.season', { number }),
      description: seasonFacts(season, t),
      badges: tag ? [{ text: t(tag) }] : undefined,
      checked,
      disabled: !choosable(season),
      onSelect: () =>
        setPicked(checked ? chosen.filter((one) => one !== number) : [...chosen, number]),
    });
  }

  let label = t(nothing ? 'requests.seasons.none' : 'requests.series');
  if (sending) label = t('requests.sending');
  else if (chosen.length > 0) {
    label = t(chosen.length === 1 ? 'requests.seasons.one' : 'requests.seasons.many', {
      seasons: seasonRanges(chosen),
    });
  }
  return (
    <ChoiceDialog
      testId="request-seasons"
      label={t('requests.seasons.title')}
      title={t('requests.seasons.title')}
      description={t('requests.seasons.lead', { title: title.title })}
      top={{
        submits: true,
        key: 'request-seasons-send',
        label,
        disabled: nothing,
        onSelect: () => onSend(toSend),
      }}
      choices={choices}
      initialKey={nothing && first !== undefined ? seasonKey(first) : undefined}
      onClose={onClose}
    />
  );
}
