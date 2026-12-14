/** Narrows the native system-call status without coercing or copying its fields. */
export function isVoiceSystemCallEvent(
  event: Record<string, unknown>,
): event is Record<string, unknown> & { callId: string; active: boolean } {
  return typeof event.callId === 'string' && typeof event.active === 'boolean';
}
