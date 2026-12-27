import { createRecordRepository, runMigrations } from '@orot/storage';
import { EvidenceSpanSchema, SourceRecordSchema } from '@orot/domain';
import { AGENT_MEMORY_NAMESPACE } from '@orot/agent-memory';
import type { EvidenceSearchRuntime } from '@orot/agent-runtime';
import type {
  JsonValue,
  LanguageModelRequest,
  ToolCall,
} from '@orot/model-runtime';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { setupVisitQuestionPeriods } from '../../../storage/visitQuestionPeriods';
import { createBoundedVisitQuestionChunkBuilder } from '../boundedEvidenceChunks';
import { prepareVisitQuestionContext } from '../evidenceService';
import { saveReviewedVisitQuestions } from '../persistence';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  appointment,
  evidenceSpan,
  now,
  sourceRecord,
} from '../testSupport/persistenceFixtures';
import { selectedOption } from '../testSupport/workflowFixtures';

const memoryHit = {
  id: 'synthetic-memory-1',
  text: '지난 진료에서 수면과 검사 결과를 먼저 확인하기로 했어요.',
  kind: 'reviewed_interaction' as const,
  provenance: {
    sourceIds: ['source-1'],
    sourceDates: [{ sourceId: 'source-1', date: '2026-10-01T00:00:00Z' }],
    reviewState: 'human_reviewed' as const,
  },
  createdAt: Date.parse('2026-10-01T00:00:00Z'),
  score: 0.9,
};
const memoryItem = {
  key: 'mem-1',
  namespace: [...AGENT_MEMORY_NAMESPACE],
  value: { ...memoryHit, memoryKey: 'mem-1' },
  score: 0.9,
  createdAt: new Date(memoryHit.createdAt),
  updatedAt: new Date(memoryHit.createdAt),
};
function toolEvidenceIds(msgs: LanguageModelRequest['messages']) {
  const ids = new Set<string>();
  for (const m of msgs) {
    if (m.role !== 'tool') continue;
    const raw = typeof m.result === 'string' ? JSON.parse(m.result) : m.result;
    (raw as { evidenceIds?: string[] } | null)?.evidenceIds?.forEach(id =>
      ids.add(id),
    );
  }
  return [...ids];
}
const locatorKind = (v: JsonValue) =>
  v && typeof v === 'object' && 'kind' in v ? v.kind : undefined;
const memoryStore = {
  batch: jest.fn(async (ops: readonly unknown[]) =>
    ops.map(op =>
      (op as { namespacePrefix?: readonly string[] } | null)
        ?.namespacePrefix?.[0] === AGENT_MEMORY_NAMESPACE[0]
        ? [memoryItem]
        : [],
    ),
  ),
  start: async () => {},
  stop: async () => {},
} as unknown as NonNullable<EvidenceSearchRuntime['store']>;

const explicitWindow = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};
const toolCalls: readonly ToolCall[] = [
  { id: 'c1', name: appDataReads.personal, arguments: { query: '검사 메모' } },
  { id: 'c2', name: appDataReads.memory, arguments: { query: '진료 기억' } },
  { id: 'c3', name: appDataReads.documents, arguments: { query: '건강검진' } },
  {
    id: 'c4',
    name: appDataReads.health,
    arguments: {
      window: explicitWindow,
      topics: ['measurements'],
      detail: 'weekly',
    },
  },
];

test('AC2: synthetic SQLite run calls records, memory, documents, and health tools and cites all four', async () => {
  const db = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(db.database);
    await db.database.transaction(setupVisitQuestionPeriods);
    const records = createRecordRepository(db.database);
    const obs = healthObservation(
      'synthetic-hr-1',
      'heart_rate',
      '2026-10-01T01:00:00Z',
    );
    for (const [k, r] of [
      ['appointment', appointment],
      ['source_record', SourceRecordSchema.parse(sourceRecord)],
      ['evidence_span', EvidenceSpanSchema.parse(evidenceSpan)],
      ['health_observation', obs],
    ] as const)
      await records.put(k as never, r as never);
    await saveSyntheticDocument(
      db.database,
      syntheticCheckupDocument(),
      '2026-10-02T00:00:00+09:00',
    );
    const localEvidence = createLocalEvidenceData(db.database);
    const prepared = await prepareVisitQuestionContext({
      now,
      maxEvidenceItems: 12,
      store: memoryStore,
      memory: { getById: async () => memoryHit, listRecords: async () => [] },
      repository: records,
      queryService: {
        queryNextConfirmedCalendarAppointment: async () => ({
          status: 'available',
          appointment,
        }),
        searchMemory: async () => ({
          status: 'available',
          hits: [memoryHit],
          limit: 3,
        }),
      },
      rag: passThroughRag,
      buildChunks: createBoundedVisitQuestionChunkBuilder(
        async () => localEvidence,
      ),
      readHealthContext: createHealthContextReader(db.database),
      resolveHealthContextWindow: localEvidence.resolveHealthContextWindow,
      currentTime: () => now,
    });
    if (prepared.status !== 'ready') throw new Error('Expected ready context.');
    const requests: LanguageModelRequest[] = [];
    const { selection, option } = selectedOption(
      {
        kind: 'language-model',
        id: 'synthetic-4tool-provider',
        displayName: 'Synthetic',
        capabilities: {
          inputTypes: ['text'],
          streaming: false,
          structuredOutput: false,
          toolCalling: true,
        },
        async generate(request) {
          const i = requests.push(request) - 1;
          if (i < toolCalls.length)
            return {
              ok: true,
              value: {
                text: '',
                finishReason: 'tool_calls',
                toolCalls: [toolCalls[i]!],
              },
            };
          const ids = toolEvidenceIds(request.messages).slice(0, 5);
          return {
            ok: true,
            value: {
              text: JSON.stringify({
                type: 'result',
                value: {
                  status: 'suggestions',
                  questions: ids.map((id, idx) => ({
                    kind: 'confirmed_fact',
                    questionText: `${['첫', '두', '세', '네', '다섯'][idx]} 번째 합성 근거를 진료에서 어떻게 확인할까요?`,
                    rationale: '해당 합성 기록을 의료진과 확인할 수 있어요.',
                    priority: 'routine',
                    evidenceIds: [id],
                  })),
                },
                citations: ids,
              }),
              finishReason: 'complete',
              toolCalls: [],
            },
          };
        },
      },
      'selected-context-remote',
    );
    const result = await runVisitQuestionWorkflow({
      prepared,
      selection,
      providerOptions: [option],
      recipient: 'synthetic-recipient',
      confirmConsent: async () => true,
    });
    if (result.status !== 'ready') throw new Error(JSON.stringify(result));
    expect(requests).toHaveLength(5);
    const finalTools = requests[4]!.messages.filter(m => m.role === 'tool');
    for (const id of ['c1', 'c2', 'c3', 'c4']) {
      const msg = finalTools.find(m => m.toolCallId === id);
      expect(
        (msg?.result as { evidenceIds?: string[] })?.evidenceIds?.length,
      ).toBeGreaterThan(0);
    }
    const cited = result.questions.flatMap(q => q.citations);
    expect(
      cited.map(c =>
        c.sourceKind === 'reviewed_memory'
          ? 'reviewed_memory'
          : locatorKind(c.locator),
      ),
    ).toEqual(
      expect.arrayContaining([
        'text_range',
        'reviewed_memory',
        'document_range',
        'health_context_period',
      ]),
    );
    expect(await prepared.revalidateEvidence(cited)).toBe(true);
    const saved = await saveReviewedVisitQuestions({
      appointmentId: appointment.id,
      expectedAppointmentRevision: prepared.appointmentRevision,
      expectedSavedQuestions: [],
      questions: result.questions.map((q, i) => ({
        ...q,
        identity: { id: `saved-q-${i}` },
      })),
      evidence: prepared.evidence,
      repository: records,
      now,
      revalidateEvidence: prepared.revalidateEvidence,
    });
    expect(saved.questions).toHaveLength(result.questions.length);
  } finally {
    db.close();
  }
});
