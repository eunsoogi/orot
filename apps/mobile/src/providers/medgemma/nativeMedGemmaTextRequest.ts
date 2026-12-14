import type { LanguageModelRequest } from '@orot/model-runtime';

type TextPart = { readonly type: 'text'; readonly text: string };
type NativeTextFrame = {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: readonly TextPart[];
};

/** The shared service already owns the authorized transcript. Keep its text
 * roles and parts intact rather than flattening system or history into user input. */
export function prepareNativeMedGemmaTextRequest(
  request: LanguageModelRequest,
) {
  if (
    request.tools?.length ||
    request.toolChoice ||
    request.responseFormat ||
    request.maxOutputTokens !== undefined ||
    request.temperature !== undefined ||
    request.messages.at(-1)?.role !== 'user'
  )
    return;

  const messages: NativeTextFrame[] = [];
  for (const message of request.messages) {
    if (
      message.role === 'tool' ||
      (message.role === 'assistant' && message.toolCalls?.length) ||
      (message.role === 'system' && messages.length !== 0)
    )
      return;
    const input =
      typeof message.content === 'string'
        ? [{ type: 'text' as const, text: message.content }]
        : message.content;
    if (!input.length) return;
    const content: TextPart[] = [];
    for (const part of input) {
      if (part.type !== 'text' || part.text.includes('\0')) return;
      content.push({ type: 'text', text: part.text });
    }
    if (!content.some(part => part.text.trim())) return;
    messages.push({ role: message.role, content });
  }
  const only = messages.length === 1 ? messages[0] : undefined;
  return {
    json: JSON.stringify({ messages }),
    legacyText:
      only?.role === 'user' && only.content.length === 1
        ? only.content[0]?.text
        : undefined,
  };
}
