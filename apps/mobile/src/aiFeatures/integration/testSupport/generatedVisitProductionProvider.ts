import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createRecordRepository } from '@orot/storage';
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
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';

export function prepareGeneratedVisitProductionProvider(
  database: SqlDatabase,
  guided: boolean,
  sixth?: 'ready' | 'needs_read' | 'unsolicited_tool' | 'selected_health',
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
      if (
        sixth === 'selected_health' &&
        request.tools?.length === 1 &&
        request.tools[0]?.name === 'local-health-context'
      )
        return providerSuccess({
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'health-second',
              name: 'local-health-context',
              arguments: {
                window: {
                  fromInclusive: '2026-10-01T00:00:00Z',
                  toExclusive: '2026-10-05T00:00:00Z',
                  timeZone: 'UTC',
                },
                topics: ['symptoms'],
              },
            },
          ],
        });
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
            sixth === 'selected_health' &&
            !requests.some(
              r =>
                r.tools?.length === 1 &&
                r.tools[0]?.name === 'local-health-context',
            )
              ? '{"decision":"needs_another_read","tool":"local-health-context"}'
              : sixth === 'needs_read'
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

/** A symptom keeps the period small enough for the final request at 4096. */
export async function seedChosenHealthRead(database: SqlDatabase) {
  const { effectiveAt, ingestedAt, provenance, reviewState } =
    healthObservation('synthetic-read', 'heart_rate', '2026-10-01T01:00:00Z');
  await createRecordRepository(database).put('symptom_entry', {
    id: 'synthetic-read',
    effectiveAt,
    recordedAt: effectiveAt,
    ingestedAt,
    provenance,
    reviewState,
    status: 'active',
    description: '합성 증상',
    severity: 3,
  });
}

export function expectChosenHealthRead(
  requests: readonly LanguageModelRequest[],
  healthRead: unknown,
) {
  expect(healthRead).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(5);
  for (const phase of [1, 3, 4]) expect(requests[phase]?.tools).toBeUndefined();
  expect(requests[2]?.tools?.map(tool => tool.name)).toEqual([
    'local-health-context',
  ]);
  expect(requests.map(request => request.maxOutputTokens)).toEqual([
    1024, 1024, 1024, 1024, 1024,
  ]);
  expect(JSON.stringify(requests[4]?.messages)).toContain('합성 증상');
  expect(JSON.stringify(requests[4]?.messages)).toContain(
    '2026년 10월 1일 01:00',
  );
}

export const generatedVisitModes = [
  ['selected-context-remote', 4096, false, true, 'selected_health'],
  ['on-device', undefined, false, true, undefined],
  ['selected-context-remote', undefined, false, true, undefined],
  ['selected-context-remote', 8192, false, true, undefined],
  ['on-device', 4096, false, true, undefined],
  ['selected-context-remote', 4096, false, true, undefined],
  ['selected-context-remote', 4096, true, true, undefined],
  ['selected-context-remote', 4096, false, false, undefined],
  ['selected-context-remote', 4096, false, true, 'ready'],
  ['selected-context-remote', 4096, false, true, 'needs_read'],
  ['selected-context-remote', 4096, false, true, 'unsolicited_tool'],
] as const;
