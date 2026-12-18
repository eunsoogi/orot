import type {
  NavigationGeometryRect,
  NavigationGeometrySnapshot,
} from './navigationGeometry';
import type { PendingRailKeyboardContinuity } from './pendingAttachedRail';

const isDocked = (
  keyboard: NavigationGeometryRect,
  window: NavigationGeometryRect,
) =>
  keyboard.width > 0 &&
  keyboard.height > 0 &&
  keyboard.x < window.x + window.width &&
  keyboard.x + keyboard.width > window.x &&
  keyboard.y >= window.y &&
  keyboard.y < window.y + window.height &&
  Math.abs(keyboard.y + keyboard.height - window.y - window.height) <= 1;

/** Only a current docked keyboard can explain a modal's vertical reflow.
 * Same-sized new windows and unrelated clipping must remeasure their own axis.
 * A covered section may limit available actions, but cannot change sides. */
export function modalRailContinuity(
  previous: NavigationGeometrySnapshot,
  current: NavigationGeometrySnapshot,
): PendingRailKeyboardContinuity {
  const oldFrame = previous.navigationFrame;
  const shortFrame = current.navigationFrame;
  // A real frame resize rotates the native receipt. A fresh short frame is
  // insufficient on its own; require the same previously admitted axis and a
  // current native receipt, behind the caller's exact same-window guard.
  const shortAxis = Boolean(
    previous.attachedRailReceipt &&
    current.attachedRailReceipt &&
    current.attachedRailReceipt !== previous.attachedRailReceipt &&
    current.hasHinge !== false &&
    oldFrame &&
    shortFrame &&
    current.navigationSide === previous.navigationSide &&
    oldFrame.x === shortFrame.x &&
    oldFrame.width === shortFrame.width &&
    shortFrame.height > 0 &&
    shortFrame.height <= shortFrame.width &&
    shortFrame.y >= current.windowBounds.y &&
    shortFrame.y + shortFrame.height <=
      current.windowBounds.y + current.windowBounds.height,
  );
  const before = previous.dockedKeyboardFrame;
  const after = current.dockedKeyboardFrame;
  if (
    !previous.attachedRailReceipt ||
    (!shortAxis &&
      current.attachedRailReceipt !== undefined &&
      current.attachedRailReceipt !== previous.attachedRailReceipt) ||
    (!shortAxis && !before && !after) ||
    (before && !isDocked(before, previous.windowBounds)) ||
    (after && !isDocked(after, current.windowBounds))
  )
    return false;

  const original = previous.viewportBounds ?? previous.windowBounds;
  const incoming = current.viewportBounds ?? current.windowBounds;
  if (
    original.x !== incoming.x ||
    original.y !== incoming.y ||
    original.width !== incoming.width ||
    previous.safeAreaInsets.left !== current.safeAreaInsets.left ||
    previous.safeAreaInsets.right !== current.safeAreaInsets.right ||
    previous.safeAreaInsets.top !== current.safeAreaInsets.top
  )
    return false;

  const continuity = shortAxis
    ? 'modal-confirmed-short-axis'
    : 'modal-keyboard-reflow';
  if (original.height === incoming.height) return continuity;
  const shrinking = incoming.height < original.height;
  const shorter = shrinking ? incoming : original;
  const taller = shrinking ? original : incoming;
  const keyboard = shrinking ? after : before;
  // Only the exact top keyboard edge can explain a different modal height.
  // An edge-clipped or independently resized sheet must remeasure its own rail.
  return keyboard &&
    taller.y + taller.height >= keyboard.y &&
    Math.abs(shorter.y + shorter.height - keyboard.y) <= 1
    ? continuity
    : false;
}
