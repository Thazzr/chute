import { Play } from 'lucide-react';
import { usePointed } from '../../app/nav';

/**
 * The web's round play button on a card, for the Magic Remote's pointer: a click on it plays, a click
 * beside it is the card's own. It is there only while the pointer is over the card, and a component of
 * its own so that the pointer coming and going does not redraw the card. It is no control: the keys
 * and assistive technology play a card with the Play key or from its menu.
 */
export function PlayDisc({ focusKey, onPlay }: { focusKey: string; onPlay: () => void }) {
  if (!usePointed(focusKey)) return null;
  return (
    <span
      className="card-play"
      data-testid="card-play"
      aria-hidden="true"
      onClick={(e) => {
        // The card around it would open its page.
        e.stopPropagation();
        onPlay();
      }}
    >
      <Play className="card-play-symbol" fill="currentColor" />
    </span>
  );
}
