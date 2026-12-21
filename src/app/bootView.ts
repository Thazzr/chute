/**
 * The boot view (`#boot` in index.html) is static markup that paints before any script. It is one
 * DOM node from the first paint to its removal, so its CSS animations never restart. It sits
 * beside `#root` and covers the app, so React never replaces it.
 *
 * The launch decides here, once: the app root settles it at the first commit, and the profile
 * screen, when it is only on its way to Home, holds it until that way is over. A removed boot
 * view never comes back, so every later call finds nothing to do.
 */

const BOOT_ID = 'boot';

/** Marks a held boot view; the mark lives on the node, so nothing outlives the node itself. */
const HELD = 'held';

function bootElement(): HTMLElement | null {
  return document.getElementById(BOOT_ID);
}

/** Any key ends the wait: what the key does under the boot view must not happen out of sight. */
function onKey(): void {
  releaseBootView();
}

/** The boot view stays at the first commit's end, until it is released. */
export function holdBootView(): void {
  const boot = bootElement();
  if (!boot) return;
  boot.dataset[HELD] = 'true';
  // Capture phase: the key reaches the screen only after the boot view is gone.
  window.addEventListener('keydown', onKey, true);
}

/** Removes the boot view for good. */
export function releaseBootView(): void {
  window.removeEventListener('keydown', onKey, true);
  bootElement()?.remove();
}

/** Called once the launch's first screen is committed: a boot view nobody holds goes now. */
export function settleBootView(): void {
  if (bootElement()?.dataset[HELD] !== 'true') releaseBootView();
}
