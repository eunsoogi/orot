// Synthetic data only: a deterministic Disease Possibility model for host
// tests. Real model wording is not verified.
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';

/** The evidence ID of an imported-document excerpt in the model's input. */
function documentEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    if (!message.content.startsWith('{')) continue;
    const payload = JSON.parse(message.content) as {
      evidence?: { evidenceId?: string; content?: string }[];
    };
    const row = payload.evidence?.find(item =>
      item.content?.startsWith('medical_document: '),
    );
    if (row?.evidenceId) return row.evidenceId;
  }
}

const finalRequested = (messages: LanguageModelRequest['messages']) =>
  messages.some(
    message =>
      message.role === 'user' &&
      typeof message.content === 'string' &&
      message.content.startsWith('Allowed citation references ('),
  );

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** Searches personal records once, then answers with `finding` citing the
 * imported-document excerpt that joined the model input. */
export function syntheticDocumentPossibilityModel(finding: string) {
  let final = 0;
  let opening = 0;
  return {
    finals: () => final,
    respond: ({
      messages,
      tools,
    }: Pick<LanguageModelRequest, 'messages'> & {
      tools?: readonly { name: string }[];
    }): LanguageModelResponse => {
      const source = documentEvidence(messages);
      if (source && finalRequested(messages)) {
        final++;
        const response: JsonObject = {
          type: 'result',
          value: {
            answerKind: 'grounded',
            answer: { ...answer, observations: finding },
          },
          citations: [source],
        };
        return {
          ...complete(JSON.stringify(response)),
          structuredOutput: response,
        };
      }
      if (
        !source &&
        tools?.some(tool => tool.name === 'local-personal-records')
      )
        return {
          text: '',
          toolCalls: [
            {
              id: 'synthetic-document-search',
              name: 'local-personal-records',
              arguments: { query: '콜레스테롤' },
            },
          ],
          finishReason: 'tool_calls',
        };
      return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
    },
  };
}
