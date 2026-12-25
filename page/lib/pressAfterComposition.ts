// On macOS, WebKit offers a mouse press to the input method first. While a syllable is still being composed (Hangul, and
// other input methods), the input method takes the press to end the composition, and the page gets only the release: no
// `mousedown`, so no `click`. The person had to press a button twice after typing.
// Measured in RightPlace Core Internal, 2026-12-24, on Close of a new message while "하" was composed:
// `compositionend`, 26 ms later `pointerup` and `mouseup` on the button, no `pointerdown`, no `mousedown`, no `click`.
// The release that follows the end of a composition without a press of its own gets the click it lost.

/** A release this long after a composition ended belongs to the press that ended it. */
const WITHIN_MS = 500;
/** RightPlace puts this on the root element of a document it repairs itself, for every page alike (Core UI from the
 *  build after 2026-12-24). There this page's own repair does nothing, so that no press is clicked twice. An older
 *  RightPlace has no such mark, and the page repairs its own presses. */
const HOST_REPAIRS = "data-rp-press-repair";

/** Repairs such presses inside `root`. Returns what takes it away again. */
export function installPressAfterComposition(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  let endedAt = -Infinity;
  /** A press is down that the page saw: its release is an ordinary one. */
  let pressed = false;
  const onEnd = () => { endedAt = performance.now(); };
  const onDown = () => { pressed = true; };
  const onUp = (event: MouseEvent) => {
    const lost = !pressed && event.button === 0 && performance.now() - endedAt < WITHIN_MS;
    pressed = false;
    endedAt = -Infinity;
    if (!lost || doc.documentElement.hasAttribute(HOST_REPAIRS)) return;
    let target = event.target instanceof Element ? event.target : null;
    // A drawing inside a button has no click of its own.
    while (target && !(target instanceof HTMLElement)) target = target.parentElement;
    if (!(target instanceof HTMLElement) || !root.contains(target)) return;
    // A press on another field would have moved the caret there.
    target.closest<HTMLElement>("input, textarea, select, [contenteditable='true']")?.focus();
    target.click();
  };
  root.addEventListener("compositionend", onEnd, true);
  // Presses are followed in the whole document: one that began outside the page is still a press.
  doc.addEventListener("mousedown", onDown, true);
  doc.addEventListener("mouseup", onUp, true);
  return () => {
    root.removeEventListener("compositionend", onEnd, true);
    doc.removeEventListener("mousedown", onDown, true);
    doc.removeEventListener("mouseup", onUp, true);
  };
}

const installed = new WeakMap<HTMLElement, { uses: number; stop(): void }>();

/** Repairs such presses for a page mounted in `container`. A page in a frame has the document to itself, so its windows
 *  and menus, which are drawn outside the container, are repaired too. A page that shares RightPlace's document keeps to
 *  its container: what lies outside belongs to others as well. Mounted twice over the same place, it is there once. */
export function installPressRepairForPage(container: HTMLElement): () => void {
  const view = container.ownerDocument.defaultView;
  const root = view && view.top !== view ? container.ownerDocument.documentElement : container;
  const have = installed.get(root);
  if (have) have.uses += 1;
  else installed.set(root, { uses: 1, stop: installPressAfterComposition(root) });
  let taken = false;
  return () => {
    const now = installed.get(root);
    if (taken || !now) return;
    taken = true;
    now.uses -= 1;
    if (now.uses > 0) return;
    now.stop();
    installed.delete(root);
  };
}
