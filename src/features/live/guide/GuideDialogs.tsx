import { useEffect, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import {
  focusFromPointer,
  FocusGroup,
  moveFocusTo,
  setFocus,
  useReturnFocus,
  type ArrowHandler,
} from '../../../app/nav';
import { Button } from '../../../app/ui';
import { useT } from '../../../i18n';
import {
  keepAtOrigin,
  mountedIndices,
  nextScrollIndex,
  useSpoilerSettings,
} from '../../../ui/media';
import { Keyboard } from '../../search/Keyboard';
import { applyKey, keyFocusKey, keyOfFocusKey, moveOnKeyboard } from '../../search/keys';
import { titleOf, type Clock, type Slot } from './listings';
import { useLineupFilters, useProgram, type Channel, type Filter } from './queries';

function Dialog({
  title,
  first,
  onClose,
  onArrow,
  children,
}: {
  title: string;
  first: string;
  onClose: () => void;
  onArrow?: ArrowHandler;
  children: ReactNode;
}) {
  useReturnFocus('live-lists', 'live-full');
  const [initial] = useState(first);
  useEffect(() => {
    void setFocus(initial);
  }, [initial]);
  return (
    <div
      className="dialog-backdrop live-guide-modal"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <FocusGroup
        className="dialog"
        focusKey="live-dialog"
        boundary
        autoRestoreFocus={false}
        onArrow={onArrow}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <h2>{title}</h2>
        {children}
      </FocusGroup>
    </div>
  );
}

export function SearchDialog({
  value,
  onSearch,
  onClose,
}: {
  value: string;
  onSearch: (search: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(value);
  const t = useT();
  const done = 'live-search-done';
  const arrows: ArrowHandler = (direction, key) => {
    const spec = keyOfFocusKey(key);
    if (!spec) return moveFocusTo(keyFocusKey('a'));
    const move = moveOnKeyboard(direction, spec);
    if ('to' in move) return moveFocusTo(keyFocusKey(move.to.id));
    if ('out' in move || 'up' in move) return moveFocusTo(done);
    return true;
  };
  return (
    <Dialog
      title={t('live.guide.search')}
      first={keyFocusKey('a')}
      onClose={onClose}
      onArrow={arrows}
    >
      <div className="search-field">
        <span className="live-guide-label">{text || t('live.guide.placeholder')}</span>
      </div>
      <div className="live-guide-search">
        <Keyboard
          startKey="a"
          onPress={(key) => setText((old) => applyKey(old, key))}
          onFocused={() => {}}
        />
        <Button focusKey={done} onClick={() => onSearch(text.trim())}>
          {t('library.filter.done')}
        </Button>
      </div>
    </Dialog>
  );
}

export interface Selection {
  label?: string;
  filter: Filter;
}

const VISIBLE = 7;
const optionKey = (index: number) => 'live-filter-' + index;

export function FilterDialog({
  selection,
  player = false,
  modes,
  onPick,
  onClose,
}: {
  selection: Selection;
  player?: boolean;
  modes: Channel['mode'][];
  onPick: (selection: Selection) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { collections, groups } = useLineupFilters(modes.includes('live'));
  const options: Selection[] = [
    { label: t('live.guide.all'), filter: {} },
    ...(player ? [{ label: t('live.guide.favorites'), filter: { favorites_only: true } }] : []),
    ...(modes.length > 1
      ? modes.map((mode) => ({
          label: t(mode === 'scheduled' ? 'live.guide.scheduled' : 'live.guide.live'),
          filter: { mode },
        }))
      : []),
    ...(collections.data ?? []).map((item) => ({
      label: item.name,
      filter: { collection_id: item.id },
    })),
    ...(groups.data?.pages ?? []).flatMap((page) =>
      page.items.map((item) => ({ label: item.name, filter: { group: item.name } })),
    ),
  ];
  let selected = options.findIndex(
    ({ filter }) =>
      filter.mode === selection.filter.mode &&
      filter.group === selection.filter.group &&
      filter.collection_id === selection.filter.collection_id,
  );
  // The guide's star can narrow a collection, mode or group to just its favorites.
  if (selection.filter.favorites_only) {
    if (selected > 0) {
      options.unshift({
        label: t('live.guide.favorites') + ' · ' + options[selected]!.label,
        filter: selection.filter,
      });
      selected = 0;
    } else if (selected === 0) selected = options.findIndex(({ filter }) => filter.favorites_only);
  }
  const [top, setTop] = useState(() => nextScrollIndex(0, selected, VISIBLE, options.length));
  const error = collections.isError || groups.isError;
  const count = options.length + (error || groups.hasNextPage ? 1 : 0);
  const focus = (index: number) => {
    if (!focusFromPointer()) setTop(nextScrollIndex(top, index, VISIBLE, count));
  };
  const arrow: ArrowHandler = (direction, key) => {
    const at = Number(key.slice('live-filter-'.length));
    if (direction === 'up' || direction === 'down')
      return moveFocusTo(optionKey(at + (direction === 'down' ? 1 : -1)));
    return true;
  };
  return (
    <Dialog
      title={t(player ? 'live.player.lists' : 'live.guide.filters')}
      first={optionKey(Math.max(0, selected))}
      onClose={onClose}
      onArrow={arrow}
    >
      <div
        className="live-guide-options"
        data-transform-scrolled="box"
        onScroll={keepAtOrigin}
        style={{ height: Math.min(count, VISIBLE) * 86 }}
      >
        {mountedIndices(top, top, VISIBLE, count, 1, 1).map((index) => {
          const option = options[index];
          const props = {
            focusKey: optionKey(index),
            style: { top: (index - top) * 86 + 5 },
            onFocused: () => focus(index),
          };
          if (!option)
            return (
              <Button
                key={index}
                {...props}
                onClick={() => {
                  if (collections.isError) void collections.refetch();
                  if (groups.isError) void groups.refetch();
                  if (!error && !groups.isFetching) void groups.fetchNextPage();
                }}
              >
                {error ? t('common.retry') : t('live.guide.more')}
              </Button>
            );
          return (
            <Button
              key={index}
              {...props}
              aria-pressed={index === selected}
              onClick={() => onPick(option)}
            >
              <span className="live-guide-label">{option.label}</span>
              {index === selected ? <Check aria-hidden="true" /> : null}
            </Button>
          );
        })}
      </div>
      {collections.isPending || groups.isLoading ? (
        <span role="status">{t('library.filter.loading')}</span>
      ) : null}
    </Dialog>
  );
}

export function SlotDialog({
  channel,
  slot,
  clock,
  onClose,
}: {
  channel: Channel;
  slot: Slot;
  clock: Clock;
  onClose: () => void;
}) {
  const t = useT();
  const spoilers = useSpoilerSettings();
  const details = useProgram(slot.program?.listing === 'none' ? undefined : slot.program?.id);
  const description =
    slot.summary?.type === 'episode' && spoilers.overviews
      ? undefined
      : (details.data?.description ?? slot.summary?.overview);
  return (
    <Dialog
      title={details.data?.title || titleOf(slot, t)}
      first="live-details-close"
      onClose={onClose}
    >
      <strong>
        {channel.name} · {clock.date(slot.start)} · {clock.range(slot)}
      </strong>
      <p>{details.data?.subtitle ?? slot.program?.subtitle}</p>
      {description ? <p className="live-guide-synopsis">{description}</p> : null}
      {details.isLoading ? <span role="status">{t('detail.loading')}</span> : null}
      <div className="dialog-actions">
        <Button focusKey="live-details-close" onClick={onClose}>
          {t('detail.close')}
        </Button>
        {details.isError ? (
          <Button focusKey="live-details-retry" onClick={() => void details.refetch()}>
            {t('common.retry')}
          </Button>
        ) : null}
      </div>
    </Dialog>
  );
}
