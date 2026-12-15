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
      medicalDocumentExcerpts?: {
        columns: string[];
        rows: unknown[][];
      };
    };
    const row = payload.evidence?.find(
      item =>
        typeof item.content === 'string' &&
        item.content.startsWith('medical_document: '),
    );
    if (row?.evidenceId) return row.evidenceId;
    const excerpts = payload.medicalDocumentExcerpts;
    if (excerpts) {
      const id = excerpts.rows[0]?.[excerpts.columns.indexOf('evidenceId')];
      if (typeof id === 'string') return id;
    }
  }
}

const finalRequested = (messages: LanguageModelRequest['messages']) =>
  messages.some(
    message =>
      message.role === 'user' &&
      typeof message.content === 'string' &&
      (message.content.startsWith('Allowed citation references (') ||
        (message.content.startsWith('JSON only:') &&
          message.content.includes(
            'Include all five nonempty Korean body sections',
          ))),
  );

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** Searches once with `search` (personal records for a topic by default),
 * then answers with `finding` citing the imported-document excerpt that
 * joined the model input. Without the named tool it never searches. */
export function syntheticDocumentPossibilityModel(
  finding: string,
  search: { readonly tool: string; readonly query: string } = {
    tool: 'local-personal-records',
    query: '콜레스테롤',
  },
) {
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
      const first = messages[0];
      // The staged scout chooses one read without seeing a tool declaration;
      // the following request must still carry the actual selected schema.
      if (
        first?.role === 'system' &&
        typeof first.content === 'string' &&
        first.content.startsWith(
          'Pick one available read using only its exact name',
        )
      )
        return complete(
          JSON.stringify(
            source ? { decision: 'ready_to_finalize' } : { tool: search.tool },
          ),
        );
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
      if (!source && tools?.some(tool => tool.name === search.tool))
        return {
          text: '',
          toolCalls: [
            {
              id: 'synthetic-document-search',
              name: search.tool,
              arguments: { query: search.query },
            },
          ],
          finishReason: 'tool_calls',
        };
      return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
    },
  };
}
