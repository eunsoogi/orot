import type { LanguageModelRequest } from '@orot/model-runtime';
import { protectedEncounterPageWire } from '@orot/provider-openai';

/** The exact protected page that a native page owner proves and submits.
 * Encounter review compares and forwards it; only the adapter reads a request. */
export interface EncounterPageWire {
  readonly instruction: string;
  readonly transcript: string;
  readonly citations: string;
  readonly schema: string;
  readonly tools?: string;
  readonly policy?: string;
  readonly continuation?: string;
}

/** The page wire of one stock authorized page request, or nothing when the
 * request is not exactly one protected encounter page. */
export function encounterPageWire(
  request: LanguageModelRequest,
): EncounterPageWire | undefined {
  const { messages, tools } = request;
  // The final step after a tool result lists no tool and keeps its policy.
  const closing = !tools?.length;
  if (closing && messages.length !== 7)
    return protectedEncounterPageWire(request);
  const policy = messages[4];
  if (
    Object.keys(request).some(k => k !== 'messages' && k !== 'tools') ||
    (messages.length !== 5 && messages.length !== 7) ||
    policy?.role !== 'system' ||
    typeof policy.content !== 'string'
  )
    return;
  const page = protectedEncounterPageWire({ messages: messages.slice(0, 4) });
  if (!page) return;
  const result = messages[6];
  if (result && result.role !== 'tool') return;
  return Object.freeze({
    ...page,
    ...(!closing && {
      tools: JSON.stringify(tools.map(tool => JSON.stringify(tool))),
    }),
    policy: policy.content,
    ...(result?.role === 'tool'
      ? {
          continuation: JSON.stringify({
            id: result.toolCallId,
            output: result.result,
          }),
        }
      : {}),
  });
}
