import type { LanguageModelMessage, LanguageModelRequest } from './contracts';

const retained = new WeakSet<LanguageModelMessage>();

/** Keep only a literal app-owned text message's identity; no field is added to the payload. */
export function retainApprovedPlainTextIdentity(message: LanguageModelMessage): boolean {
  if (
    message.role !== 'user' ||
    typeof message.content !== 'string' ||
    Object.getPrototypeOf(message) !== Object.prototype ||
    Reflect.ownKeys(message).length !== 2 ||
    !Object.getOwnPropertyDescriptor(message, 'role')?.writable ||
    !Object.getOwnPropertyDescriptor(message, 'content')?.writable
  )
    return false;
  Object.freeze(message);
  retained.add(message);
  return true;
}

/** Apply only after the transport has verified the complete approved request. */
export function restoreApprovedPlainTextIdentity(
  approved: LanguageModelRequest,
  wire: LanguageModelRequest,
): LanguageModelRequest {
  if (!approved.messages.some((message) => retained.has(message))) return wire;
  return {
    ...wire,
    messages: wire.messages.map((message, index) => {
      const original = approved.messages[index];
      return original &&
        retained.has(original) &&
        original.role === 'user' &&
        message.role === 'user' &&
        typeof original.content === 'string' &&
        original.content === message.content
        ? original
        : message;
    }),
  };
}
