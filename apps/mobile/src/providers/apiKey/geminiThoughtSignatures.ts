/** Gemini thought signatures for function calls.
 * https://ai.google.dev/gemini-api/docs/thinking#signatures: signatures "are required
 * to maintain reasoning continuity across multi-turn interactions" and "can be attached
 * to any part, such as living inside `functionCall` parts"; the errors page lists
 * `missing_thought_signature` ("The response is missing a required thought signature").
 * The shared tool-call contract has no vendor metadata field, so each signature stays
 * in memory keyed by its call id and is returned on the same `functionCall` part when
 * that call is replayed. The value is opaque vendor data, never a credential, and the
 * map is bounded so an abandoned conversation cannot grow it. */
const limit = 256;
const signatures = new Map<string, string>();

export function rememberThoughtSignature(callId: string, signature: string) {
  signatures.delete(callId);
  signatures.set(callId, signature);
  while (signatures.size > limit) {
    const oldest = signatures.keys().next().value;
    if (oldest === undefined) break;
    signatures.delete(oldest);
  }
}

export function thoughtSignatureFor(callId: string): string | undefined {
  return signatures.get(callId);
}

let sequence = 0;
/** Locally invented call ids must stay unique across responses so one call's
 * signature is never replayed on another call. */
export function nextLocalCallSuffix(): string {
  sequence += 1;
  return `${sequence.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
