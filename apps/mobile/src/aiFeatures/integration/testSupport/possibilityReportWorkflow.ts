import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { window } from './healthContextPersistenceFixture';

function requestEvidence(
  messages: LanguageModelRequest['messages'],
  allowMultiple = false,
) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length === 1 || (allowMultiple && ids.length > 0)) return ids[0];
    }
    if (!text.startsWith('{')) continue;
    const payload = JSON.parse(text) as {
      records?: { evidenceId?: string; content?: string }[];
    };
    const source = payload.records?.find(row =>
      row.content?.startsWith('health_context: '),
    );
    if (source?.evidenceId) return source.evidenceId;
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
export function syntheticPossibilityReportWorkflow(medication?: {
  failFinal: boolean;
}) {
  let sent = 0;
  const name = medication ? 'local-personal-records' : 'local-health-context';
  let final = 0;
  let opening = 0;
  const workflow = ({
    messages,
    tools,
  }: Pick<LanguageModelRequest, 'messages'> & {
    tools?: readonly { name: string }[];
  }): LanguageModelResponse => {
    const source = requestEvidence(messages, Boolean(medication));
    if (source) {
      final++;
      if (medication?.failFinal)
        throw new Error('Synthetic final response unavailable');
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
    if ((!medication || !sent) && tools?.some(tool => tool.name === name)) {
      sent++;
      return {
        text: '',
        toolCalls: [
          {
            id: 'synthetic-health-context',
            name,
            arguments: medication
              ? { query: 'SyntheticDrug' }
              : { window, topics: ['measurements'] },
          },
        ],
        finishReason: 'tool_calls',
      };
    }
    return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
  };
  return { workflow, sent: () => sent, finals: () => final };
}
