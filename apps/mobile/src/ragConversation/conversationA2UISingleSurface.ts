import { conversationA2UIFrameLimit } from './conversationA2UI';
import { isObject } from './taskHistory';

/** Decode one candidate surface; callers still own all caption and graph admission checks. */
export function parseSingleConversationA2UISurface(value: unknown) {
  if (!Array.isArray(value) || value.length !== 1) return;
  const raw: unknown = value[0];
  if (typeof raw !== 'string' || raw.length > conversationA2UIFrameLimit)
    return;
  try {
    const message: unknown = JSON.parse(raw);
    if (!isObject(message)) return;
    const frame = message.createSurface;
    if (isObject(frame)) return { message, frame };
  } catch {
    // Let the caller retain its original fallback for malformed frames.
  }
}
