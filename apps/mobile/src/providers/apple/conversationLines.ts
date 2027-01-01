import type {
  LanguageModelInputPart,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { readCanonicalHealthPromptWitness } from '../canonicalHealthPromptWitness';
import { compactAppleEvidenceMessage } from './compactEvidenceMessage';
import { codedError } from './schema-helpers';

/** Every prompt line with the index of the request message it came from.
 * A separate session receives all lines; a kept session only the new ones. */
export function appleConversationLines(
  request: LanguageModelRequest,
): readonly { readonly message: number; readonly text: string }[] {
  const lines: { message: number; text: string }[] = [];
  // In a prefixed Conversation request the person's words are in the last user
  // message before the first reply or tool result. A small model otherwise answers
  // the app's own notes.
  const roles = request.messages.map(message => message.role);
  const replied = roles.findIndex(role => role !== 'system' && role !== 'user');
  const turn = request.conversationPrefix
    ? roles.slice(0, replied < 0 ? undefined : replied).lastIndexOf('user')
    : undefined;
  request.messages.forEach((message, index) => {
    const push = (text: string) => lines.push({ message: index, text });
    if (message.role === 'system') return;
    if (message.role === 'tool') {
      push(
        'Tool result ' +
          message.toolCallId +
          ': ' +
          JSON.stringify(message.result),
      );
      return;
    }
    const content = appleTextContent(message.content);
    push(
      (message.role === 'user' && turn !== undefined && index < turn
        ? 'app'
        : message.role) +
        ': ' +
        (message.role === 'user'
          ? compactAppleEvidenceMessage(
              content,
              readCanonicalHealthPromptWitness(message),
            )
          : content),
    );
    if (message.role === 'assistant' && message.toolCalls?.length)
      push('Requested tools: ' + JSON.stringify(message.toolCalls));
  });
  return lines;
}

export function appleTextContent(
  content: string | readonly LanguageModelInputPart[],
): string {
  if (typeof content === 'string') return content;
  return content
    .map(part => {
      if (part.type !== 'text') {
        throw codedError(
          'UNSUPPORTED_INPUT',
          'Apple Foundation Models accepts text input only.',
        );
      }
      return part.text;
    })
    .join('\n');
}
