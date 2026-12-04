import type { LanguageModelResponse } from '@orot/model-runtime';

export function responseTitle(response: LanguageModelResponse) {
  if (response.finishReason !== 'complete' || response.toolCalls.length) return;
  let content: unknown = response.structuredOutput;
  if (content === undefined) {
    try {
      content = JSON.parse(response.text);
    } catch {
      return;
    }
  }
  if (
    !content ||
    typeof content !== 'object' ||
    Object.keys(content).length !== 1 ||
    !('title' in content) ||
    typeof content.title !== 'string'
  )
    return;
  const title = content.title.trim();
  return title &&
    Array.from(title).length <= 40 &&
    /^[\p{L}\p{M}\p{N} ()·.,-]+$/u.test(title)
    ? title
    : undefined;
}
