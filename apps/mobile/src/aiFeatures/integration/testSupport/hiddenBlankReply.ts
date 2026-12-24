import type { AppleNativeResponse } from '@orot/provider-apple';

const answer = '합성 답변이에요.';
/** More blanks than any real reply holds, and three times what the limit for a model
 * without a declared window lets through. */
const RUNAWAY = 50_000;

/** A Conversation reply whose layout list never ends: blanks follow its first item, as
 * in the recorded silent replies. The model had not written `citations` yet, except
 * with `citationsFirst`, where every required field precedes the blanks. */
export function runawayReply(citations: string[], citationsFirst = false) {
  const cite = `"citations":${JSON.stringify(citations)}`;
  const value =
    `"type":"result","value":{"answerKind":"${citations.length ? 'grounded' : 'conversation'}",` +
    `"answer":"${answer}","a2uiFrames":["☐ ${answer}"${' '.repeat(RUNAWAY)}]}`;
  return citationsFirst ? `{${cite},${value}}` : `{${value},${cite}}`;
}

/** How the Apple SDK treats blank output, as recorded with the real model: it is
 * generated and counted but never delivered. At the limit the SDK closes the JSON and
 * calls the reply complete. Without a limit the reply runs until the window is full. */
export function hiddenBlankReply(
  text: string,
  limit?: number,
  countsTokens = true,
): Partial<AppleNativeResponse> & {
  readonly error?: { readonly code: string; readonly message: string };
} {
  const blanks = text.indexOf(' '.repeat(RUNAWAY));
  if (blanks < 0 && !countsTokens)
    return { structuredOutput: JSON.parse(text) };
  if (blanks < 0)
    return {
      outputTokenCount: Math.ceil(new TextEncoder().encode(text).length / 4),
    };
  const visible = `${text.slice(0, blanks)}]}}`;
  if (limit === undefined)
    return {
      text: visible,
      error: {
        code: 'CONTEXT_LIMIT_EXCEEDED',
        message: 'The selected Apple model context was exceeded.',
      },
    };
  return {
    text: visible,
    structuredOutput: JSON.parse(visible),
    // The SDK stopped four tokens after the limit in every recorded reply.
    ...(countsTokens && { outputTokenCount: limit + 4 }),
  };
}
