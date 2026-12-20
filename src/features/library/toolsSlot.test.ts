import { describe, expect, it, vi } from 'vitest';
import { createToolsSlot } from './toolsSlot';

describe('createToolsSlot', () => {
  it('holds nothing at first and returns what was set', () => {
    const slot = createToolsSlot();
    expect(slot.get()).toBeNull();
    slot.set('tools');
    expect(slot.get()).toBe('tools');
    slot.set(null);
    expect(slot.get()).toBeNull();
  });

  it('calls every subscriber on each set', () => {
    const slot = createToolsSlot();
    const first = vi.fn();
    const second = vi.fn();
    slot.subscribe(first);
    slot.subscribe(second);
    slot.set('a');
    slot.set('b');
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('stops calling a subscriber that unsubscribed, and leaves the others alone', () => {
    const slot = createToolsSlot();
    const gone = vi.fn();
    const kept = vi.fn();
    const unsubscribe = slot.subscribe(gone);
    slot.subscribe(kept);
    unsubscribe();
    slot.set('a');
    expect(gone).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledTimes(1);
  });
});
