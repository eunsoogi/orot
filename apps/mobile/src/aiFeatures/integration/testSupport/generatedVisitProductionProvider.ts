import type { SqlDatabase } from '@orot/storage';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { createVisitQuestionEvidenceAliases } from '../../../agent/visitQuestions/evidenceAliases';
import {
  makeProvider,
  preparedContext,
} from '../../../agent/visitQuestions/testing/workflowFixtures';

export function prepareGeneratedVisitProductionProvider(
  database: SqlDatabase,
  guided: boolean,
  sixth?: 'ready' | 'needs_read' | 'unsolicited_tool',
) {
  const health = createHealthContextTool(
    createHealthContextReader(database),
    new LocalEvidenceReferenceRegistry(),
    'visit',
  );
  const healthRead = jest.fn(health.search);
  const prepared = {
    ...preparedContext(),
    ...(sixth ? { healthContextTool: { ...health, search: healthRead } } : {}),
  };
  const alias = createVisitQuestionEvidenceAliases(
    prepared.evidence.batch,
  ).aliasBatch({
    items: [
      {
        sourceKind: 'generated_artifact',
        sourceId: 's1',
        sourceRevision: 'sr1',
        evidenceId: 'e1',
        evidenceRevision: 'er1',
        locator: { kind: 'local-evidence', token: 'e1' },
        effectiveTime: null,
        reviewState: 'unreviewed',
        content: 'Synthetic',
      },
    ],
    coverage: [],
    conflicts: [],
  }).items[0]!;
  const citation = referenceOnly(alias);
  const questions = [
    '이전 결과를 어떻게 확인할까요?',
    '이 결과에서 살펴볼 점이 있나요?',
    '다음 진료에 무엇을 준비할까요?',
  ].map(questionText => ({
    kind: 'confirmed_fact',
    questionText,
    rationale: '이전 AI 결과를 의료진과 확인할 수 있어요.',
    priority: 'routine',
    evidenceIds: [citation.evidenceId],
  }));
  const outputs = [
    JSON.stringify({
      text: '',
      toolCalls: [
        {
          id: 'search',
          name: 'local-conversation-artifacts',
          arguments: { query: 'Synthetic' },
        },
      ],
      finishReason: 'tool_calls',
    }),
    JSON.stringify({
      type: 'result',
      value: { status: 'suggestions', questions },
      citations: [citation.evidenceId],
    }),
  ];
  const { provider: original } = makeProvider(outputs);
  const requests: LanguageModelRequest[] = [];
  const provider: LanguageModelProvider = {
    ...original,
    capabilities: {
      ...original.capabilities,
      structuredOutput: guided,
      requestControls: ['maxOutputTokens'],
    },
    async generate(request) {
      requests.push(request);
      // Middleware may ask for a bounded tool decision after the completed read.
      // The final reply still comes from the existing result fixture.
      if (
        (request.messages.some(message => message.role === 'tool') ||
          (sixth && !request.tools?.length)) &&
        request.messages.some(
          message =>
            message.role === 'system' &&
            typeof message.content === 'string' &&
            message.content.includes('ready_to_finalize'),
        )
      ) {
        if (sixth === 'unsolicited_tool')
          return providerSuccess({
            text: '',
            toolCalls: [
              {
                id: 'unoffered',
                name: 'local-health-context',
                arguments: { topics: ['measurements'] },
              },
            ],
            finishReason: 'tool_calls',
          });
        return providerSuccess({
          text:
            sixth === 'needs_read'
              ? '{"decision":"needs_another_read"}'
              : '{"decision":"ready_to_finalize"}',
          toolCalls: [],
          finishReason: 'complete',
        });
      }
      return original.generate(request);
    },
  };
  return { healthRead, prepared, provider, requests };
}
