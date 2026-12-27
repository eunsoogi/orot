import type { EvidenceSpan, SourceRecord } from '@orot/domain';
import { chunkEvidenceSpan } from '@orot/rag';
import type { EvidenceChunk } from '@orot/rag';
import { createRecordRepository, runMigrations } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import type { AiFeatureServiceDependencies } from '../src/aiFeatures/integration/featureServices';
import type { AiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import type { VisitQuestionEvidenceItem } from '../src/agent/visitQuestions/taskContract';
import { localEvidenceFingerprint } from '../src/agent/visitQuestions/evidence';
import { fingerprint } from '../src/aiFeatures/integration/evidenceUtils';
import { runEvidenceSourceDuoConversation } from './evidenceSourceDuoConversationRunner';

const SOURCE_RECORD_ID = 'synthetic-evidence-source-duo-record';
const EVIDENCE_SPAN_ID = 'synthetic-evidence-source-duo-excerpt';
const SOURCE_TEXT = '합성 원문 기록: 측정 결과를 저장할 때 남긴 설명입니다.';
const EFFECTIVE_AT = '2026-10-20T08:00:00.000Z';

export const evidenceSourceDuoFixtureRecords = {
  source: {
    id: SOURCE_RECORD_ID,
    title: '합성 저장 기록',
    sourceKind: 'user_note',
    effectiveAt: EFFECTIVE_AT,
    recordedAt: EFFECTIVE_AT,
    ingestedAt: EFFECTIVE_AT,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  } satisfies SourceRecord,
  excerpt: {
    id: EVIDENCE_SPAN_ID,
    sourceRecordId: SOURCE_RECORD_ID,
    text: SOURCE_TEXT,
    effectiveAt: EFFECTIVE_AT,
    recordedAt: EFFECTIVE_AT,
    ingestedAt: EFFECTIVE_AT,
    provenance: {
      origin: 'imported',
      sourceRecordIds: [SOURCE_RECORD_ID],
    },
    reviewState: { status: 'unreviewed' },
    locator: { kind: 'text_range', startOffset: 0, endOffset: 13 },
  } satisfies EvidenceSpan,
};

const sourceChunk: EvidenceChunk = chunkEvidenceSpan(
  evidenceSourceDuoFixtureRecords.excerpt,
);

/** Keeps the visit-question citation anchored to the exact persisted Duo fixture rows. */
export const evidenceSourceDuoVisitQuestionCitation: VisitQuestionEvidenceItem =
  {
    sourceKind: 'personal_record',
    sourceId: sourceChunk.metadata.sourceId,
    sourceRevision: localEvidenceFingerprint([
      {
        sourceId: SOURCE_RECORD_ID,
        revision: localEvidenceFingerprint(
          evidenceSourceDuoFixtureRecords.source,
        ),
      },
    ]),
    evidenceId: sourceChunk.metadata.evidenceId,
    evidenceRevision: localEvidenceFingerprint(
      evidenceSourceDuoFixtureRecords.excerpt,
    ),
    locator: sourceChunk.metadata.evidenceLocator,
    effectiveTime: sourceChunk.metadata.effectiveTime,
    reviewState: 'unreviewed',
    content: sourceChunk.text,
  };

/** Seeds only the reserved synthetic source and refuses to replace an unexpected existing row. */
export async function seedEvidenceSourceDuoRecords(
  database: SqlDatabase,
): Promise<void> {
  await runMigrations(database);
  const records = createRecordRepository(database);
  const source = evidenceSourceDuoFixtureRecords.source;
  const savedSource = await records.get('source_record', source.id);
  if (savedSource && fingerprint(savedSource) !== fingerprint(source)) {
    throw new Error('The reserved evidence source fixture ID is already used.');
  }
  if (!savedSource) await records.put('source_record', source);

  const excerpt = evidenceSourceDuoFixtureRecords.excerpt;
  const savedExcerpt = await records.get('evidence_span', excerpt.id);
  if (savedExcerpt && fingerprint(savedExcerpt) !== fingerprint(excerpt)) {
    throw new Error(
      'The reserved evidence excerpt fixture ID is already used.',
    );
  }
  if (!savedExcerpt) await records.put('evidence_span', excerpt);
}

/** Keeps retrieval fixture-controlled while leaving SQLCipher reads, citation registration, and source reading real. */
export function createEvidenceSourceDuoServiceDependencies(
  selectedAi: AiFeatureServiceDependencies['selectedAi'],
): AiFeatureServiceDependencies {
  return {
    selectedAi,
    loadLocalData: loadEvidenceSourceDuoLocalData,
    summaryStorage: async () => ({
      append: async () => undefined,
      list: async () => [],
      read: async () => null,
      readWithStatus: async () => null,
    }),
    ragRunner: runEvidenceSourceDuoConversation,
  };
}

/** The source fixture stays opt-in; other scenarios keep the app's own dependencies. */
export function selectAiFeatureProbeDependencies(
  settings: Readonly<Record<string, unknown>>,
  selectedAi: AiFeatureServiceDependencies['selectedAi'],
): AiFeatureServiceDependencies | undefined {
  return settings.OROT_EVIDENCE_SOURCE_DUO_VISUAL_STATE === 'synthetic'
    ? createEvidenceSourceDuoServiceDependencies(selectedAi)
    : undefined;
}

async function loadEvidenceSourceDuoLocalData(): Promise<AiFeatureLocalData> {
  // The opt-in probe uses the app's encrypted database, but seeds before its normal data adapter is cached.
  const [{ openAiFeatureLocalData }, { openLocalAgentMemoryDatabase }] =
    await Promise.all([
      import('../src/aiFeatures/integration/localData'),
      import('../src/storage/secureDatabase'),
    ]);
  const database = await openLocalAgentMemoryDatabase();
  await seedEvidenceSourceDuoRecords(database);
  const data = await openAiFeatureLocalData();

  return {
    ...data,
    loadMemoryRecords: async () => [],
    readManualHistoryCandidates: async () => ({
      candidates: [],
      hasMoreCandidates: false,
    }),
    async readCandidates(query, signal, scope) {
      const selection = await data.readCandidates(query, signal, scope);
      const [excerpt, source] = await Promise.all([
        data.repository.readRecord('evidence_span', EVIDENCE_SPAN_ID, signal),
        data.repository.readRecord('source_record', SOURCE_RECORD_ID, signal),
      ]);
      if (!excerpt || !source) {
        throw new Error('The synthetic evidence source is unavailable.');
      }
      return {
        ...selection,
        candidates: [{ kind: 'evidence_span', record: excerpt }],
        dependencies: [{ kind: 'source_record', record: source }],
        hasMoreCandidates:
          selection.hasMoreCandidates || selection.candidates.length > 0,
      };
    },
    async loadCurrentChunks(identities, signal) {
      if (signal?.aborted)
        throw new Error('The synthetic evidence request was cancelled.');
      return identities.some(
        identity =>
          identity.kind === 'evidence_span' && identity.id === EVIDENCE_SPAN_ID,
      )
        ? [sourceChunk]
        : [];
    },
    rag: {
      // A fixed search order avoids embedding work without changing citation validation or reading.
      index: async () => undefined,
      search: async (_query, chunks, limit) =>
        chunks.slice(0, limit).map((chunk, index) => ({
          chunk,
          score: 1,
          lexicalRank: index + 1,
          vectorRank: index + 1,
        })),
    },
  };
}
