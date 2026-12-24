import type { LanguageModelRequest } from '@orot/model-runtime';
import type { MockAppleStep } from './appleModelMockBridge';

// Preserve the consented public query; require abstracts through result coverage, not query rewriting.
// Missing abstracts must still fail shipping coverage checks.
export const RAG_WORKFLOW_PUBLIC_QUERY = 'sleep duration adults';

const ALLOWED_CITATION_REFERENCES_PREFIX =
  'Allowed citation references (return citations as their evidenceId strings; do not invent IDs):\n';

function requireFormat(request: LanguageModelRequest, name: string) {
  if (request.responseFormat?.name !== name)
    throw new Error(
      'Unexpected model request format: ' + request.responseFormat?.name,
    );
}

/** Mock SDK text follows the compiled guided schema; shipping normalization still unwraps mixed responses. */
function structuredReply(request: LanguageModelRequest, value: unknown) {
  return {
    text: JSON.stringify(
      request.tools?.length ? { kind: 'structured', value } : value,
    ),
  };
}

/** Reads the prompt allowlist because the native output schema omits citation enums that Apple expands. */
function citationIds(request: LanguageModelRequest): string[] {
  requireFormat(request, 'task_response');
  const allowlistMessage = request.messages.find(
    message =>
      message.role === 'user' &&
      'content' in message &&
      typeof message.content === 'string' &&
      message.content.startsWith(ALLOWED_CITATION_REFERENCES_PREFIX),
  );
  if (
    !allowlistMessage ||
    !('content' in allowlistMessage) ||
    typeof allowlistMessage.content !== 'string'
  )
    throw new Error('A grounded mock response requires supplied citation IDs');

  let references: unknown;
  try {
    references = JSON.parse(
      allowlistMessage.content.slice(ALLOWED_CITATION_REFERENCES_PREFIX.length),
    );
  } catch {
    throw new Error('The supplied citation allowlist was invalid');
  }
  if (
    !Array.isArray(references) ||
    !references.length ||
    references.some(reference => typeof reference !== 'string')
  )
    throw new Error('A grounded mock response requires supplied citation IDs');

  return references;
}

const calendar =
  (count: number): MockAppleStep =>
  request => {
    const ids = citationIds(request);
    if (
      ids.length !== count ||
      ids.some((id, index) => id !== 'calendar-candidate-' + (index + 1))
    )
      throw new Error(
        'Calendar fixture must classify every original candidate exactly once',
      );
    const classifications = ids.map((candidateId, index) => ({
      candidateId,
      decision:
        index === 0
          ? 'medical_low'
          : index === 1
            ? 'non_medical_low'
            : 'uncertain_high',
    }));
    return {
      text: JSON.stringify({
        type: 'result',
        value: { classifications },
        citations: ids,
      }),
    };
  };

const visit: MockAppleStep = request => {
  const ids = citationIds(request);
  if (ids.length !== 1)
    throw new Error('Visit fixture requires its one synthetic source');
  const questions = [
    '선생님, 최근 수면 변화와 관련해 무엇을 확인하면 좋을까요?',
    '선생님, 다음 진료까지 수면 기록에 어떤 내용을 남기면 좋을까요?',
    '선생님, 잠에서 일찍 깨는 변화를 상담할 때 무엇을 말씀드리면 좋을까요?',
  ].map(questionText => ({
    questionText,
    rationale: '합성 기록에 최근 수면 변화가 있어요.',
    priority: 'routine',
    evidenceIds: ids,
  }));
  return structuredReply(request, {
    type: 'result',
    value: { status: 'suggestions', questions },
    citations: ids,
  });
};

/** Fixed scripts model outcomes; they do not assess Apple model quality or decide application assertions. */
export function appleModelMockScript(
  operation: string,
): readonly MockAppleStep[] {
  if (operation === 'apple-model')
    return [
      request => {
        requireFormat(request, 'visit_question');
        return {
          snapshots: [
            '{"question":{"text":"선생님, "}}',
            JSON.stringify({
              question: {
                text: '선생님, 최근 수면 변화와 관련해 무엇을 확인하면 좋을까요?',
              },
              source: { id: 'synthetic-source-42' },
            }),
          ],
        };
      },
      () => ({
        text: 'This delayed mock response must be cancelled.',
        delayMs: 250,
      }),
    ];
  if (operation === 'calendar-classification')
    return [calendar(3), calendar(3)];
  if (operation === 'apple-workflow')
    return [
      calendar(1),
      visit,
      request => ({ ...visit(request), delayMs: 250 }),
    ];
  if (operation === 'rag-workflow')
    return [
      request => {
        requireFormat(request, 'task_response');
        const name = 'europe-pmc-publication-search';
        // Conversation-capable tasks offer tools without forcing a social turn to search.
        // This fixture represents the model choosing literature research for a factual question.
        if (!request.tools?.some(tool => tool.name === name))
          throw new Error(
            'The empty-library fixture requires the supplied publication tool',
          );
        // This is a mock SDK response, not evidence that the real SDK invoked Tool.call.
        return {
          text: JSON.stringify({
            kind: 'tool_calls',
            toolCalls: [
              { name, arguments: { topics: ['adult_sleep_duration'] } },
            ],
          }),
        };
      },
      request => {
        const ids = citationIds(request);
        if (!ids.includes('MED:100'))
          throw new Error(
            'The literature fixture requires its synthetic source',
          );
        return structuredReply(request, {
          type: 'result',
          value: {
            answerKind: 'grounded',
            answer:
              '검색된 공개 문헌에서 성인의 수면 시간에 관한 자료를 확인했어요. 이 응답은 앱 흐름 검증을 위한 고정 mock 문구이며, 검색 결과 일부에 한정되고 개인의 진료를 대신하지 않아요.',
            // Bind the scripted result to the exact synthetic adapter revision and abstract.
            literature: [
              {
                evidenceId: 'MED:100',
                sourceRevision: 'retrieved:2026-10-07T03:00:00.000Z',
                evidenceRevision: 'updated:2025-02-01',
                populationSpan:
                  'Synthetic public abstract for workflow verification.',
                resultSpan:
                  'Synthetic public abstract for workflow verification.',
                statisticSpan: '',
                limitationSpan: '',
                measure: 'qualitative',
                value: '',
                confidenceInterval: '',
              },
            ],
            a2uiFrames: [],
          },
          citations: ['MED:100'],
        });
      },
    ];
  throw new Error('Unknown Foundation Models mock operation: ' + operation);
}
