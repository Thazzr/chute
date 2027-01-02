import { createContext } from 'react';
import { useBackSlot, type BackSlot, type ContentBack } from '../../app/shell/ShellBack';

/** The library screen's slot for the Back handler of the list or panel that is open over it. */
export const OverlayBackContext = createContext<BackSlot>(null);

/**
 * Lets a panel with more than one level take Back for its inner levels (a facet's values go back
 * to the list of facets) before the screen closes it. The screen owns the one Back route.
 */
export const useOverlayBack = (handler: ContentBack): void =>
  useBackSlot(OverlayBackContext, handler);
