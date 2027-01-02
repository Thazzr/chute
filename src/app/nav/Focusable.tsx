import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
} from 'react';
import { useFocusable } from '@noriginmedia/norigin-spatial-navigation';
import { admitArrowStep } from './arrowPace';
import { ArrowContext, type ArrowDirection } from './arrows';
import { dropHold, registerHold, registerRepeat } from './hold';
import { FrameContext } from './ScreenFrame';
import { getCurrentFocusKey, setFocus, setFocusFromPointer } from './init';

/**
 * Lets a container hear which element got the focus, whatever the element is (a pill, a card in a
 * list a feature owns). The containers remember it, to put the focus back there: the shell per tab,
 * a library per view, the settings per section, whose rows also scroll with it.
 */
export const FocusTrackerContext = createContext<((focusKey: string) => void) | null>(null);

interface ItemOptions {
  /** Must be stable across renders and screen visits: focus memory finds the element by it. */
  focusKey: string;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Called when this element receives the focus (arrow keys, setFocus or the pointer). */
  onFocused?: () => void;
}

interface HoldOption {
  /**
   * OK held down (HOLD_OK_MS), with the arrow keys' focus or the pointer's cursor on the element, or
   * the yellow key. With it a tap of OK acts on release, because until then it could still become a
   * hold; without it OK acts on key-down. A click of the pointer acts on release either way.
   */
  onHold?: () => void;
}

interface RepeatOption {
  /** A held OK clicks the element again with every repeat of the key; anywhere else it clicks once. */
  repeatOk?: boolean;
}

/**
 * Joins one element to the spatial navigation: OK clicks it, the Magic Remote pointer and DOM
 * focus move the shared focus state to it, so 5-way keys continue from wherever the pointer is.
 */
function useNavItem<E extends HTMLElement>({
  focusKey,
  autoFocus,
  disabled,
  onFocused,
  onHold,
  repeatOk,
}: ItemOptions & HoldOption & RepeatOption) {
  const frame = useContext(FrameContext);
  const tracker = useContext(FocusTrackerContext);
  const arrow = useContext(ArrowContext);
  const arrowRef = useRef(arrow);
  const click = useRef<() => void>(() => undefined);
  const focused = useRef<() => void>(() => undefined);
  const hold = useRef(onHold);
  const { ref } = useFocusable<unknown, E>({
    focusKey,
    focusable: !disabled,
    onEnterPress: () => click.current(),
    // False keeps the library from searching when a group above decided the press (arrows.ts).
    // A dropped repeat (a held key, see arrowPace.ts) is decided like a handled press: no search.
    onArrowPress: (direction) =>
      admitArrowStep() && arrowRef.current?.(direction as ArrowDirection, focusKey) !== true,
    onFocus: () => focused.current(),
    onBlur: () => dropHold(focusKey),
  });

  useLayoutEffect(() => {
    arrowRef.current = arrow;
    click.current = () => ref.current?.click();
    focused.current = () => {
      tracker?.(focusKey);
      onFocused?.();
    };
    hold.current = onHold;
  });

  // Registered once, not per handler: a new `onHold` during a press must not end the press.
  const holdable = onHold !== undefined && !disabled;
  useEffect(() => {
    if (!holdable) return;
    return registerHold(focusKey, {
      click: () => click.current(),
      hold: () => hold.current?.(),
    });
  }, [holdable, focusKey]);

  useEffect(() => (repeatOk ? registerRepeat(focusKey) : undefined), [repeatOk, focusKey]);

  // Registered after useFocusable's own effect, so the element is known to the service here.
  useEffect(() => {
    const wantsFocus = Boolean(autoFocus) && !disabled;
    if (frame) frame.onMounted(focusKey, wantsFocus);
    else if (wantsFocus) void setFocus(focusKey);
    return () => frame?.onUnmounted(focusKey);
    // Once per mount: focus is claimed when the element appears, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focusHere = (fromPointer: boolean) => () => {
    if (disabled || getCurrentFocusKey() === focusKey) return;
    void (fromPointer ? setFocusFromPointer(focusKey) : setFocus(focusKey));
  };
  // Hover moves the focus but never scrolls (see origin.ts). It follows real pointer movement, not
  // mouseenter: Chromium fires that under a resting cursor whenever the layout under it changes.
  // onFocus covers DOM focus that did not come from the service (touch, a script).
  return { ref, handlers: { onMouseMove: focusHere(true), onFocus: focusHere(false) } };
}

export interface FocusableProps
  extends
    Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'autoFocus' | 'onMouseMove' | 'onFocus'>,
    ItemOptions,
    HoldOption,
    RepeatOption {}

/** A button that takes part in 5-way navigation. */
export function Focusable({
  focusKey,
  autoFocus,
  disabled,
  onFocused,
  onHold,
  repeatOk,
  type,
  ...rest
}: FocusableProps) {
  const { ref, handlers } = useNavItem<HTMLButtonElement>({
    focusKey,
    autoFocus,
    disabled,
    onFocused,
    onHold,
    repeatOk,
  });
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled}
      data-focus-key={focusKey}
      {...handlers}
      {...rest}
    />
  );
}

export interface FocusableInputProps
  extends
    Omit<InputHTMLAttributes<HTMLInputElement>, 'autoFocus' | 'onMouseMove' | 'onFocus'>,
    ItemOptions {}

/** A text field that takes part in 5-way navigation; Left, Right and Enter stay with the field. */
export function FocusableInput({
  focusKey,
  autoFocus,
  disabled,
  onFocused,
  ...rest
}: FocusableInputProps) {
  const { ref, handlers } = useNavItem<HTMLInputElement>({
    focusKey,
    autoFocus,
    disabled,
    onFocused,
  });
  return <input ref={ref} disabled={disabled} data-focus-key={focusKey} {...handlers} {...rest} />;
}
