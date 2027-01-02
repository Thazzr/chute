import { Check, Film, ListVideo, Trash2, Tv } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FocusGroup,
  focusFromPointer,
  getCurrentFocusKey,
  isInside,
  moveFocusTo,
  setFocus,
  setFocusFromPointer,
  useBackHandler,
  useFocusHeir,
  useReturnFocus,
} from '../../app/nav';
import { useSilo } from '../../app/SiloContext';
import { Button } from '../../app/ui';
import { useT } from '../../i18n';
import { FocusIndexMemory, useMediaUrl, type RowPlace, type RowReach } from '../../ui/media';
import { Line, LineItem, LinePoster } from '../home/LineList';
import { RowStack, useStackPlace } from '../home/RowStack';
import type { RoomSnapshot } from './queries';
import type { Suggestion } from './suggestions';

export const SUGGESTION_LIST_KEY = 'party-suggestions';
export const SUGGESTIONS_BUTTON_KEY = 'party-suggestions-open';
const ROW = 'suggestion:';
const REMOVE = 'suggestion-remove:';
/** The list shows five rows at once, in the largest text fewer. */
const REACH: RowReach = { moving: [5, 5], resting: [5, 5], most: 11 };

interface SuggestionActions {
  /** What OK on a row does, and what follows it; without it the rows only tell. */
  onChoose?: (suggestion: Suggestion, onDone?: () => void) => void;
  onRemove: (suggestion: Suggestion) => void;
}

interface SuggestionListProps extends SuggestionActions {
  room: RoomSnapshot;
  suggestions: readonly Suggestion[];
  /** The room votes: a row says how many votes it has, and whether the viewer's is one of them. */
  voting: boolean;
  /** The first row takes the focus as it appears. */
  autoFocus?: boolean;
}

/** What is suggested in the room, one under the other, with a button to remove what the viewer may. */
export function SuggestionList({
  room,
  suggestions,
  voting,
  autoFocus = false,
  onChoose,
  onRemove,
}: SuggestionListProps) {
  const [memory] = useState(() => new FocusIndexMemory());
  const { activeRow, stack } = useStackPlace(suggestions, memory);
  const place = useRef(activeRow);
  useLayoutEffect(() => {
    place.current = activeRow;
  });
  // The votes of others can move the row with the focus out of sight, and an element that moves in the
  // document loses the browser's focus: it gets it anew, which also scrolls to it. Without the focus the
  // list goes along with the row it was left at, around which the rows are built.
  useEffect(() => {
    const focusKey = getCurrentFocusKey();
    if (isInside(focusKey, SUGGESTION_LIST_KEY)) {
      void (focusFromPointer() ? setFocusFromPointer : setFocus)(focusKey);
      return;
    }
    const rows = document.querySelectorAll('.party-suggestions .line-item');
    rows[place.current]?.scrollIntoView?.({ block: 'nearest' });
  }, [suggestions]);
  return (
    <FocusGroup
      focusKey={SUGGESTION_LIST_KEY}
      enterable
      className="party-suggestions"
      data-testid="party-suggestions"
      // To the row's own button and back, and no further.
      onArrow={(direction, fromKey) =>
        (direction === 'right' && moveFocusTo(fromKey.replace(ROW, REMOVE))) ||
        (direction === 'left' && moveFocusTo(fromKey.replace(REMOVE, ROW)))
      }
    >
      <RowStack
        stack={stack}
        focusKey="party-suggestion-rows"
        reach={REACH}
        renderRow={(suggestion, { rowIndex, mounted, onRowFocused }) => (
          <SuggestionLine
            suggestion={suggestion}
            room={room}
            voting={voting}
            leading={voting && rowIndex === 0 && suggestion.vote_count > 0}
            autoFocus={autoFocus && rowIndex === 0}
            rowIndex={rowIndex}
            mounted={mounted}
            onRowFocused={onRowFocused}
            onChoose={onChoose}
            onRemove={onRemove}
          />
        )}
      />
    </FocusGroup>
  );
}

function SuggestionLine({
  suggestion,
  room,
  voting,
  leading,
  autoFocus,
  rowIndex,
  mounted,
  onRowFocused,
  onChoose,
  onRemove,
}: SuggestionActions &
  Pick<RowPlace, 'rowIndex' | 'mounted' | 'onRowFocused'> & {
    suggestion: Suggestion;
    room: RoomSnapshot;
    voting: boolean;
    leading: boolean;
    autoFocus: boolean;
  }) {
  const t = useT();
  const { baseUrl } = useSilo();
  const mediaUrl = useMediaUrl();
  const { id, title, subtitle, vote_count: votes, voted_by_me: voted } = suggestion;
  const by = room.members?.find(
    (member) =>
      member.user_id === suggestion.suggester_user_id &&
      member.profile_id === suggestion.suggester_profile_id,
  );
  const byName = by?.is_self
    ? t('watchParty.suggestedByYou')
    : by && t('watchParty.suggestedBy', { name: by.display_name });
  // Whoever suggests sends the address along, and the app asks no other host than the server for it.
  const poster = mediaUrl(suggestion.poster_url);
  const rowFocused = () => onRowFocused(rowIndex);
  return (
    <LineItem title="" mounted={mounted}>
      <Line
        id={id}
        focusKey={`${ROW}${id}`}
        testId="party-suggestion"
        autoFocus={autoFocus}
        onFocused={rowFocused}
        aria-pressed={voting ? voted : undefined}
        aria-disabled={!onChoose}
        onClick={onChoose && (() => onChoose(suggestion))}
        end={
          room.self_can_manage_room || by?.is_self ? (
            <RemoveButton
              focusKey={`${REMOVE}${id}`}
              title={title}
              onFocused={rowFocused}
              onClick={() => onRemove(suggestion)}
            />
          ) : null
        }
      >
        <LinePoster
          src={poster?.startsWith(`${baseUrl}/`) ? poster : null}
          icon={suggestion.content_type === 'episode' ? Tv : Film}
        />
        <span className="line-text">
          <span className="line-title">{title}</span>
          <span className="party-suggestion-facts">
            {leading ? <span className="party-leading">{t('watchParty.leading')}</span> : null}
            <span>{[subtitle, byName].filter(Boolean).join(' · ')}</span>
          </span>
        </span>
        {voting ? (
          <span className="party-votes" data-mine={voted}>
            <span className="party-votes-count">
              {voted ? <Check size={26} aria-hidden="true" /> : null}
              {votes}
            </span>{' '}
            {t(votes === 1 ? 'watchParty.votes.one' : 'watchParty.votes')}
          </span>
        ) : null}
      </Line>
    </LineItem>
  );
}

/** It leaves with its row, and the focus goes to a neighbour of that. */
function RemoveButton({
  focusKey,
  title,
  onFocused,
  onClick,
}: {
  focusKey: string;
  title: string;
  onFocused: () => void;
  onClick: () => void;
}) {
  const t = useT();
  const noteFocus = useFocusHeir(focusKey);
  return (
    <Button
      focusKey={focusKey}
      className="party-remove"
      aria-label={t('watchParty.remove', { title })}
      onFocused={() => {
        noteFocus();
        onFocused();
      }}
      onClick={onClick}
    >
      <Trash2 size={30} aria-hidden="true" />
    </Button>
  );
}

/** While they are read for the first time. */
export function SuggestionListSkeleton() {
  const t = useT();
  return (
    <div
      role="status"
      aria-label={t('watchParty.suggestions.loading')}
      className="party-suggestions"
    >
      {[1, 2, 3].map((row) => (
        <div key={row} className="line-item line" aria-hidden="true">
          <div className="btn line-row skeleton">
            <span className="line-poster skeleton-block" />
            <span className="line-text">
              <span className="skeleton-line skeleton-line-title" />
              <span className="skeleton-line skeleton-line-sub" />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * While the host picks, the suggestions wait behind a button. It goes with the last of them, and the
 * list it has opened with it.
 */
export function SuggestionsButton({
  autoFocus,
  onChoose,
  ...list
}: Omit<SuggestionListProps, 'voting'>) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const onFocused = useFocusHeir(SUGGESTIONS_BUTTON_KEY);
  return (
    <>
      <Button
        focusKey={SUGGESTIONS_BUTTON_KEY}
        className="party-button"
        autoFocus={autoFocus}
        onFocused={onFocused}
        onClick={() => setOpen(true)}
      >
        <ListVideo size={28} aria-hidden="true" />
        {t('watchParty.suggestions.open', { count: list.suggestions.length })}
      </Button>
      {open
        ? createPortal(
            <SuggestionsDialog
              {...list}
              onChoose={onChoose && ((suggestion) => onChoose(suggestion, () => setOpen(false)))}
              onClose={() => setOpen(false)}
            />,
            document.body,
          )
        : null}
    </>
  );
}

function SuggestionsDialog({
  onClose,
  ...list
}: Omit<SuggestionListProps, 'voting' | 'autoFocus'> & { onClose: () => void }) {
  const t = useT();
  useBackHandler(onClose);
  useReturnFocus();
  useEffect(() => {
    void setFocus(SUGGESTION_LIST_KEY);
  }, []);
  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey="party-suggestions-dialog"
        boundary
        autoRestoreFocus={false}
        className="dialog dialog-choices"
        role="dialog"
        aria-modal="true"
        aria-labelledby="party-suggestions-title"
        data-testid="party-suggestions-dialog"
      >
        <h2 id="party-suggestions-title">{t('watchParty.suggestions')}</h2>
        <SuggestionList {...list} voting={false} />
      </FocusGroup>
    </div>
  );
}
