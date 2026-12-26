import { useCallback, useRef, useState } from 'react';

/**
 * The writes behind a setting's rows, one sequence at a time: `saving` while one runs, when a press
 * does nothing. A step that throws stops its sequence, and `failed` names the row that was used
 * until a sequence goes through.
 */
export function useWriteSequence<Row extends string>() {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<Row | null>(null);
  // Set at once, where `saving` only shows after the next render: two presses in a row are one run.
  const running = useRef(false);

  /** Resolves to whether the sequence went through (false: it failed, or another one was running). */
  const run = useCallback(async (row: Row, sequence: () => Promise<void>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setSaving(true);
    try {
      await sequence();
      setFailed(null);
      return true;
    } catch {
      setFailed(row);
      return false;
    } finally {
      running.current = false;
      setSaving(false);
    }
  }, []);

  return { saving, failed, run };
}
