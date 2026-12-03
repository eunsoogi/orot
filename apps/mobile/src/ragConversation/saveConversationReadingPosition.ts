import type { Owner } from './conversationReadingPositionTypes';
import type { useConversationReadingPosition } from './useConversationReadingPosition';
import { conversationReadingKey } from './conversationReadingAnchor';
/** Capture the durable row at the end of the gesture, before hydration can move it. */
export function saveConversationReadingPosition(
  state: Owner,
  input: Parameters<typeof useConversationReadingPosition>[0],
  current: () => boolean,
  override?: { offset?: number; bottom?: boolean },
) {
  if (!current() || !state.id || input.blocked || input.focused) return;
  const offset = override?.offset ?? input.geometry.current?.offset;
  if (offset === undefined || state.origin === null) return;
  const origin = state.origin;
  let chosen:
    | {
        key: NonNullable<ReturnType<typeof conversationReadingKey>>;
        y: number;
      }
    | undefined;
  input.messages.forEach((message, index) => {
    const y = state.rows.get(message.id);
    const key = conversationReadingKey(input.messages, index);
    if (y === undefined || !key) return;
    const absolute = origin + y.y;
    if (!chosen || (absolute <= offset && absolute > chosen.y))
      chosen = { key, y: absolute };
  });
  if (!chosen) return;
  state.write = {
    ...chosen.key,
    offset: Math.max(0, offset - chosen.y),
    bottom: override?.bottom ?? input.followsBottom.current,
  };
  flushConversationReadingPosition(state, current);
}

/** Serialize the latest reader position only under the current protected lease. */
export function flushConversationReadingPosition(
  state: Owner,
  current: () => boolean,
) {
  if (!current() || !state.ready || state.writing || !state.write) return;
  const { id, storage, version } = state;
  if (!id || !storage || version === undefined) {
    state.write = undefined;
    return;
  }
  state.writing = true;
  (async () => {
    try {
      while (current() && state.write) {
        const position = state.write;
        state.write = undefined;
        try {
          await storage.write(id, version, position, current);
        } catch {
          // A rejected coordinate must not strand a newer position under this lease.
        }
      }
    } finally {
      state.writing = false;
    }
  })();
}
