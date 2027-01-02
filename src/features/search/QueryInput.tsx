import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Keyboard } from './Keyboard';
import { applyKey, type KeySpec } from './keys';
import { fieldShift } from './layout';
import type { SearchMemory } from './searchMemory';

/**
 * The query field with the on-screen keyboard under it. What is typed goes to `onText` and into
 * `memory`, which also knows the key the focus comes back to.
 */
export function QueryInput({
  text,
  memory,
  onText,
  onFocused,
}: {
  text: string;
  memory: Pick<SearchMemory, 'setQuery' | 'lastKey' | 'rememberKey'>;
  /** Must be stable, like `onFocused`: the keyboard is skipped while its props are the same. */
  onText: (text: string) => void;
  /** Any key got the focus. */
  onFocused?: () => void;
}) {
  const t = useT();
  // The text is left-aligned, and shifted left only when it is wider than the field.
  const boxRef = useRef<HTMLSpanElement>(null);
  const runRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const run = runRef.current;
    if (box && run) setShift(fieldShift(run.offsetWidth, box.clientWidth));
  }, [text]);

  const textRef = useRef(text);
  const press = useCallback(
    (key: KeySpec) => {
      const next = applyKey(textRef.current, key);
      if (next === textRef.current) return;
      textRef.current = next;
      memory.setQuery(next);
      onText(next);
    },
    [memory, onText],
  );
  const keyFocused = useCallback(
    (key: KeySpec) => {
      memory.rememberKey(key.id);
      onFocused?.();
    },
    [memory, onFocused],
  );
  return (
    <div className="search-left">
      <div className="search-field" data-testid="search-field" aria-label={t('search.field')}>
        <span ref={boxRef} className="search-field-inner">
          <span
            ref={runRef}
            className="search-run"
            data-testid="search-run"
            style={{ transform: `translateX(${-shift}px)` }}
          >
            {text === '' ? (
              <>
                <span className="search-caret is-first" aria-hidden="true" />
                <span className="search-placeholder">{t('search.placeholder')}</span>
              </>
            ) : (
              <>
                <span className="search-text" data-testid="search-text">
                  {text}
                </span>
                <span className="search-caret" aria-hidden="true" />
              </>
            )}
          </span>
        </span>
      </div>
      <Keyboard startKey={memory.lastKey ?? 'a'} onPress={press} onFocused={keyFocused} />
    </div>
  );
}
