import {
  canReuseConsent,
  consentRevision,
} from '../agent/execution/consentRevision';
import {
  apiCredentialMutation,
  voiceSelectionMutation,
} from '../voiceSettings/voiceConsentIdentity';

export function captureObservedVoiceCloseAuthority() {
  const credential = apiCredentialMutation.capture();
  const selection = voiceSelectionMutation.capture();
  const consent = consentRevision();
  return () =>
    credential?.() === true &&
    selection?.() === true &&
    canReuseConsent() &&
    consentRevision() === consent;
}

/** Safety bounds, not expected call sizes: a one-hour call stays far below
 * them. They only keep a malformed event flood from filling memory or one
 * database row. The native buffer applies the same two limits; past them it
 * stops at a fragment boundary and reports `truncated`, never a silent cut. */
export const MAX_OBSERVED_CAPTION_UNITS = 1_000_000;
export const MAX_OBSERVED_CAPTION_LINES = 20_000;
/** Room for both limits with every character JSON-escaped. */
export const MAX_OBSERVED_CAPTION_JSON = 8_000_000;

export type ObservedVoiceCaptionLine = Readonly<{
  order: number;
  role: 'user' | 'assistant';
  text: string;
}>;

/** All caption text received during one call, in order. It can still miss
 * parts of the call or differ from the audio, so it is never a full record. */
export type ObservedVoiceCaptions = Readonly<{
  callId: string;
  status: 'observed_incomplete';
  lines: readonly ObservedVoiceCaptionLine[];
  /** The call exceeded a bound above; the text stops at this point. */
  truncated?: true;
}>;

export function parseObservedVoiceCaptions(
  input: unknown,
  callId: string,
): ObservedVoiceCaptions | undefined {
  if (
    !/^live-\d{1,16}-\d{1,16}$/u.test(callId) ||
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  )
    return;
  const value = input as Record<string, unknown>;
  const { truncated, ...rest } = value;
  if (
    Object.keys(rest).sort().join(',') !== 'callId,lines,status' ||
    ('truncated' in value && truncated !== true) ||
    value.callId !== callId ||
    value.status !== 'observed_incomplete' ||
    !Array.isArray(value.lines) ||
    value.lines.length === 0 ||
    value.lines.length > MAX_OBSERVED_CAPTION_LINES
  )
    return;
  const lines: ObservedVoiceCaptionLine[] = [];
  let order = -1;
  let size = 0;
  let hasText = false;
  for (const line of value.lines as unknown[]) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) return;
    const item = line as Record<string, unknown>;
    if (
      Object.keys(item).sort().join(',') !== 'order,role,text' ||
      typeof item.order !== 'number' ||
      !Number.isSafeInteger(item.order) ||
      item.order < 0 ||
      item.order <= order ||
      (item.role !== 'user' && item.role !== 'assistant') ||
      typeof item.text !== 'string' ||
      !item.text
    )
      return;
    order = item.order;
    size += item.text.length;
    if (size > MAX_OBSERVED_CAPTION_UNITS) return;
    hasText ||= item.text.trim() !== '';
    lines.push({ order, role: item.role, text: item.text });
  }
  if (!hasText) return;
  return {
    callId,
    status: 'observed_incomplete' as const,
    lines,
    ...(truncated === true ? { truncated } : {}),
  };
}

/** Join consecutive fragments of one speaker without changing a character.
 * A gap in `order` keeps fragments apart. The saved-caption view and the model
 * input both use this, so they always show the same text. */
export function joinObservedCaptionLines(
  lines: readonly ObservedVoiceCaptionLine[],
): readonly ObservedVoiceCaptionLine[] {
  const joined: {
    order: number;
    role: 'user' | 'assistant';
    parts: string[];
  }[] = [];
  let previousOrder: number | undefined;
  for (const { order, role, text } of lines) {
    const last = joined.at(-1);
    if (last?.role === role && previousOrder === order - 1)
      last.parts.push(text);
    else joined.push({ order, role, parts: [text] });
    previousOrder = order;
  }
  return joined.map(({ parts, ...line }) => ({
    ...line,
    text: parts.join(''),
  }));
}

/** Distinct native Live close shape. A call without captions still returns the
 * duration receipt alone. Caption corruption cannot erase a valid receipt. */
export function splitLiveVoiceClose(value: unknown, expectedCallId: string) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return undefined;
  const close = value as Record<string, unknown>;
  if (
    Object.keys(close).length !== 3 ||
    close.kind !== 'live_observed_close' ||
    typeof close.duration !== 'object' ||
    close.duration === null
  )
    return undefined;
  return {
    duration: close.duration,
    captions: parseObservedVoiceCaptions(close.captions, expectedCallId),
  };
}
