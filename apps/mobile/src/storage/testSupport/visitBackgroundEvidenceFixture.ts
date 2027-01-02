import {
  retainedRecords,
  type RetainedMaterial,
} from '../../aiFeatures/integration/retainedMaterial';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  appointment,
  evidenceSpan,
  sourceRecord,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createConversationArtifactTool } from '../../aiFeatures/integration/conversationArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createVisitQuestionSourceService } from '../../aiFeatures/integration/visitQuestionSourceRegistration';
import type { NextVisitQuestion } from '../../nextVisitQuestions/types';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

export const VISIT_SESSION_ID = 'visit-background-session';
export const PRIOR_SESSION_ID = 'prior-ai-results-session';
export const VISIT_TURN_ID = 'visit-background-turn';
export const VISIT_CREATED_AT = '2026-10-08T00:00:00.000Z';

/** Seed an appointment, three personal records for 1-3 citations, and N prior ordinary AI results. */
export async function seedPriorAiResultsForVisit(
  database: SqlDatabase,
  count: number,
  paddingLength = 0,
) {
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  await storage.createSession(PRIOR_SESSION_ID, generation);
  await storage.createSession(VISIT_SESSION_ID, generation);
  const records = createRecordRepository(database);
  await records.put('appointment', appointment);
  await records.put('source_record', sourceRecord as never);
  await records.put('evidence_span', evidenceSpan as never);

  const extraRecords = ['source-record-2', 'source-record-3'].map(id => ({
    ...sourceRecord,
    id,
  }));
  const extraSpans = [
    ['span-2', 'source-record-2', '혈압 메모 Bb'],
    ['span-3', 'source-record-3', '복약 메모 Cc'],
  ].map(([id, sourceRecordId, text]) => ({
    ...evidenceSpan,
    id,
    sourceRecordId,
    provenance: { origin: 'derived', sourceRecordIds: [sourceRecordId] },
    text,
  }));
  for (const record of extraRecords)
    await records.put('source_record', record as never);
  for (const span of extraSpans)
    await records.put('evidence_span', span as never);

  const padding = paddingLength > 0 ? '가'.repeat(paddingLength) : '';
  const baseMs = Date.parse('2026-10-01T00:00:00.000Z');
  for (let index = 0; index < count; index += 1) {
    const id = `prior-ai-${String(index + 1).padStart(3, '0')}`;
    const createdAt = new Date(baseMs + index * 60_000).toISOString();
    const question = `Earlier question ${index + 1}`;
    const answer = `Earlier AI answer ${index + 1} summary.${padding}`;
    await storage.startRequest({
      id,
      sessionId: PRIOR_SESSION_ID,
      sessionVersion: 0,
      question,
      createdAt,
    });
    await storage.append({
      id,
      sessionId: PRIOR_SESSION_ID,
      createdAt,
      providerId: 'synthetic-provider',
      modelId: 'synthetic-model',
      status: 'complete',
      question,
      answer,
      sources: [],
      citations: [],
    });
  }

  const allSpans = [evidenceSpan, ...extraSpans];
  const allSources = [sourceRecord, ...extraRecords];
  const citationItems: VisitQuestionEvidenceItem[] = [];
  const read = new Map<string, RetainedMaterial>();
  for (let i = 0; i < allSpans.length; i += 1) {
    const sr = (await records.get('source_record', allSources[i].id))!;
    const sp = (await records.get('evidence_span', allSpans[i].id))!;
    read.set(
      sp.id,
      retainedRecords([
        { kind: 'source_record', record: sr },
        { kind: 'evidence_span', record: sp },
      ]),
    );
    citationItems.push({
      sourceKind: 'personal_record',
      sourceId: sr.id,
      sourceRevision: localEvidenceFingerprint(sr),
      evidenceId: sp.id,
      evidenceRevision: localEvidenceFingerprint(sp),
      effectiveTime: sp.effectiveAt ?? null,
      reviewState: 'unreviewed',
      locator: sp.locator ?? null,
      content: sp.text,
    });
  }
  return {
    storage,
    records,
    data: buildVisitTestLocalData(database, storage),
    citationItems,
    retained: (item: VisitQuestionEvidenceItem) => read.get(item.evidenceId),
  };
}

/** Build a synthetic repository wrapper over SQLite supporting readRecord and querySource. */
export function buildVisitTestLocalData(
  database: SqlDatabase,
  storage: ReturnType<typeof createConversationArtifactStorage>,
) {
  const records = createRecordRepository(database);
  const spanIdsBySource: Record<string, string> = {
    [sourceRecord.id]: evidenceSpan.id,
    'source-record-2': 'span-2',
    'source-record-3': 'span-3',
  };
  const data = {
    ...localData([]).data,
    openConversationArtifactStorage: async () => storage,
    repository: {
      readRecord: (kind: Parameters<typeof records.get>[0], id: string) =>
        records.get(kind, id),
      querySource: async (sourceId: string) => {
        const sr = await records.get('source_record', sourceId);
        const spanId = spanIdsBySource[sourceId];
        const sp = spanId
          ? await records.get('evidence_span', spanId)
          : undefined;
        if (!sr || !sp) return { status: 'unavailable' as const };
        return {
          status: 'available' as const,
          complete: true,
          records: [
            { kind: 'source_record' as const, record: sr },
            { kind: 'evidence_span' as const, record: sp },
          ],
        };
      },
    } as never,
  };
  return {
    ...data,
    conversationArtifactDiscovery: async (
      registry: LocalEvidenceReferenceRegistry,
    ) =>
      createConversationArtifactDiscovery({
        database,
        storage,
        registry,
        data,
      }),
  };
}

/** Read all seeded prior AI results in pages of at most 8 via the stock tool, registering every source. */
export async function readPriorAiResultsInPagesOfEight(input: {
  database: SqlDatabase;
  storage: ReturnType<typeof createConversationArtifactStorage>;
  data: ReturnType<typeof localData>['data'];
  registry: LocalEvidenceReferenceRegistry;
  expectedCount: number;
}) {
  const signal = new AbortController().signal;
  const dataWithDiscovery = buildVisitTestLocalData(
    input.database,
    input.storage,
  );
  const tool = createConversationArtifactTool(
    dataWithDiscovery,
    input.registry,
  );
  const background: VisitQuestionEvidenceItem[] = [];
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const page = await tool.search({
      input: cursor ? { query: 'Earlier', cursor } : { query: 'Earlier' },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: 8,
      maxPayloadBytes: 256 * 1024,
      executionLimits: 'unbounded',
      operationRunId: 'visit-bg-run',
      operationKey: 'visit-bg-key',
      signal,
    });
    if (!('items' in page)) throw new Error('Unexpected consent request.');
    pages += 1;
    expect(page.items.length).toBeLessThanOrEqual(8);
    background.push(...(page.items as VisitQuestionEvidenceItem[]));
    const nextCursor = page.coverage[0]?.nextCursor;
    if (!nextCursor) break;
    cursor = nextCursor;
  }
  expect(background).toHaveLength(input.expectedCount);
  expect(pages).toBeGreaterThanOrEqual(Math.ceil(input.expectedCount / 8));
  return {
    background,
    dataWithDiscovery,
    registerSource: createVisitQuestionSourceService(
      input.registry,
      async () => dataWithDiscovery,
    ).registerVisitQuestionSource,
  };
}

export const VISIT_QUESTION_TEXTS = [
  '검사 메모 내용을 확인해 주실 수 있나요?',
  '혈압 메모 추세를 상담할 수 있을까요?',
  '복약 메모 일정을 조정할 필요가 있을까요?',
  '최근 기록 흐름을 함께 살펴볼 수 있을까요?',
  '다음 진료 전에 준비할 사항이 있을까요?',
] as const;

export function buildVisitQuestionCandidates(
  citationItems: readonly VisitQuestionEvidenceItem[],
  background: readonly VisitQuestionEvidenceItem[],
  questionCount: number,
): readonly NextVisitQuestion<VisitQuestionEvidenceItem>[] {
  return Array.from({ length: questionCount }, (_, index) => ({
    identity: { id: `vq-bg-${index + 1}` },
    kind: 'confirmed_fact' as const,
    questionText: VISIT_QUESTION_TEXTS[index]!,
    rationale: '기록된 메모를 바탕으로 확인해요.',
    priority: index === 0 ? ('important' as const) : ('routine' as const),
    citations: citationItems.slice(
      0,
      Math.min((index % 3) + 1, citationItems.length),
    ),
    generatedArtifactContext: background,
  }));
}
