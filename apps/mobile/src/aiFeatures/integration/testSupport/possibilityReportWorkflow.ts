import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { window } from './healthContextPersistenceFixture';

function requestEvidence(
  messages: LanguageModelRequest['messages'],
  embedded = false,
) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length === 1) return ids[0];
    }
    if (!text.startsWith('{')) continue;
    const payload = JSON.parse(text) as {
      records?: { evidenceId?: string; content?: string }[];
      evidence?: {
        evidenceId?: string;
        content?: string | { health_context?: unknown };
      }[];
    };
    const source = payload.records?.find(row =>
      row.content?.startsWith('health_context: '),
    );
    if (source?.evidenceId) return source.evidenceId;
    if (!embedded) continue;
    const current = payload.evidence?.find(
      row =>
        typeof row.evidenceId === 'string' &&
        (typeof row.content === 'string'
          ? row.content.startsWith('health_context: ')
          : Boolean(row.content?.health_context)),
    );
    if (current?.evidenceId) return current.evidenceId;
  }
}

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** A synthetic model for one grounded possibility report: it reads the
 * health context once, then returns the structured report citing it.
 * `finals()` counts the final structured answers it produced. */
export function syntheticPossibilityReportWorkflow() {
  let final = 0;
  let opening = 0;
  const workflow = ({
    messages,
    tools,
  }: Pick<LanguageModelRequest, 'messages'> & {
    tools?: readonly { name: string }[];
  }): LanguageModelResponse => {
    const first = messages[0];
    const isScout =
      first?.role === 'system' &&
      typeof first.content === 'string' &&
      first.content.startsWith(
        'Pick one available read using only its exact name',
      );
    const embedded =
      isScout ||
      messages.some(
        message =>
          message.role === 'system' &&
          typeof message.content === 'string' &&
          message.content.includes(
            'Include all five nonempty Korean body sections',
          ),
      );
    const source = requestEvidence(messages, embedded);
    if (isScout)
      return complete(
        JSON.stringify(
          source
            ? { decision: 'ready_to_finalize' }
            : { tool: 'local-health-context' },
        ),
      );
    if (source) {
      final++;
      const response: JsonObject = {
        type: 'result',
        value: { answerKind: 'grounded', answer },
        citations: [source],
      };
      return {
        ...complete(JSON.stringify(response)),
        structuredOutput: response,
      };
    }
    if (tools?.some(tool => tool.name === 'local-health-context'))
      return {
        text: '',
        toolCalls: [
          {
            id: 'synthetic-health-context',
            name: 'local-health-context',
            arguments: { window, topics: ['measurements'] },
          },
        ],
        finishReason: 'tool_calls',
      };
    return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
  };
  return { workflow, finals: () => final };
}
