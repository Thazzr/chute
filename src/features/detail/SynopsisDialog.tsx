import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  Focusable,
  FocusGroup,
  setFocus,
  useReturnFocus,
  type ArrowDirection,
} from '../../app/nav';
import { useT } from '../../i18n';
import { useTextScale } from '../../ui/textScale';

const CLOSE_KEY = 'synopsis-close';

/** One Up or Down press moves the text by three lines (36 px each at text scale 1, see src/styles/detail.css). */
export const SYNOPSIS_STEP = 108;

/**
 * The full text over a page (a synopsis, a biography, a list of explanations). Close has the focus
 * and the arrow keys cannot leave the dialog; the page routes Back to `onClose`, and the focus
 * returns to the button that opened it. A text taller than the dialog scrolls with Up and Down,
 * three lines a press: the text is not focusable, so the dialog's arrow handler moves it (a
 * transform, no layout), and a soft fade at the top and the bottom says where more text follows.
 */
export function SynopsisDialog({
  title,
  text,
  onClose,
}: {
  title: string;
  text: ReactNode;
  onClose: () => void;
}) {
  const t = useT();
  useReturnFocus();

  useEffect(() => {
    void setFocus(CLOSE_KEY);
  }, []);

  // --- Scrolling the text -----------------------------------------------------------------------
  const boxRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  // How far the text can move: its height beyond the box. Measured, since the box's height
  // follows the window and the font.
  const [max, setMax] = useState(0);
  const measure = useCallback(() => {
    const box = boxRef.current;
    const inner = textRef.current;
    if (!box || !inner) return;
    const next = Math.max(0, inner.offsetHeight - box.clientHeight);
    setMax(next);
    setOffset((old) => Math.min(old, next));
  }, []);
  useLayoutEffect(() => {
    measure();
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    // Fonts arriving or a different window size change the heights after the first measure.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (textRef.current) observer.observe(textRef.current);
    return () => observer.disconnect();
  }, [measure, text]);

  const latest = useRef({ max });
  useLayoutEffect(() => {
    latest.current = { max };
  });
  const step = SYNOPSIS_STEP * useTextScale();
  const arrow = useCallback(
    (direction: ArrowDirection) => {
      if (direction !== 'up' && direction !== 'down') return false;
      const delta = direction === 'down' ? step : -step;
      setOffset((old) => Math.max(0, Math.min(latest.current.max, old + delta)));
      // The press is decided here whether or not the text scrolls: there is nowhere else to go.
      return true;
    },
    [step],
  );

  return (
    <div className="dialog-backdrop">
      <FocusGroup
        focusKey="synopsis-dialog"
        boundary
        autoRestoreFocus={false}
        onArrow={arrow}
        className="dialog dialog-synopsis"
        role="dialog"
        aria-modal="true"
        aria-labelledby="synopsis-title"
        data-testid="synopsis-dialog"
      >
        <h2 id="synopsis-title">{title}</h2>
        <div
          ref={boxRef}
          className="synopsis-scroll"
          data-testid="synopsis-scroll"
          data-transform-scrolled="page"
          data-more-above={offset > 0}
          data-more-below={offset < max}
        >
          <div
            ref={textRef}
            className="synopsis-full"
            data-testid="synopsis-full"
            style={{ transform: `translateY(${-offset}px)` }}
          >
            {text}
          </div>
        </div>
        <div className="dialog-actions">
          <Focusable focusKey={CLOSE_KEY} className="btn" onClick={onClose}>
            {t('detail.close')}
          </Focusable>
        </div>
      </FocusGroup>
    </div>
  );
}
