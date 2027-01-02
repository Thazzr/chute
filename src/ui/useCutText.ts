import { useLayoutEffect, useRef, useState } from 'react';
import { useTextScale } from './textScale';

/**
 * Whether the text of a clamped paragraph goes on past its last line, and the ref that paragraph
 * needs. `room` is about how many characters its lines hold: it decides where there is no layout,
 * and it changes with the number of lines, so the paragraph is measured again.
 */
export function useCutText(text: string, room: number) {
  const textScale = useTextScale();
  const ref = useRef<HTMLParagraphElement>(null);
  const [measured, setMeasured] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const { clientHeight, scrollHeight } = ref.current!;
    // Without a layout (the unit tests) every box is 0 px high: the length estimate stands.
    setMeasured(clientHeight > 0 ? scrollHeight > clientHeight + 1 : null);
  }, [text, room, textScale]);
  return [ref, measured ?? text.length > room] as const;
}
