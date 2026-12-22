import { sqlPageOrder } from '../../conversationTools/evidenceSearchQuery';
import {
  LOCAL_MEMORY_MAX_RESULTS,
  type EvidenceSearchRuntime,
  type LocalMemoryHit,
} from '@orot/agent-runtime';
import type { HybridSearchOptions } from '@orot/rag';
import type { LocalE5RagService } from '../../rag/localE5RagService';
import {
  createVisitQuestionEvidenceCollection,
  type VisitQuestionEvidenceCollection,
} from './evidenceCollection';
import { visitQuestionEvidenceIdentityKey } from './evidenceAliases';
import type {
  VisitQuestionEvidenceRepository,
  VisitQuestionChunkBuilder,
} from './evidenceRevalidation';
import { searchReviewedMemoryFromStore } from './reviewedMemorySearch';

export type VisitQuestionSearchSource = 'personal_record' | 'reviewed_memory';
type VisitQuestionRagPort = Pick<LocalE5RagService, 'index' | 'search'>;

const PERSONAL_RECORD_TYPES = [
  'encounter',
  'health_observation',
  'medication_assertion',
  'medication_definition',
  'dose_event',
  'symptom_entry',
  'evidence_span',
] as const;

/** Splits one shared evidence budget across the three local source families. */
export function visitQuestionEvidenceLimits(maxEvidenceItems: number) {
  if (!Number.isInteger(maxEvidenceItems) || maxEvidenceItems < 3) {
    throw new Error(
      'Visit-question evidence budget must allow one result per local source family.',
    );
  }
  const transcriptResultLimit = Math.min(
    2,
    Math.max(1, Math.floor(maxEvidenceItems / 4)),
  );
  const memoryResultLimit = transcriptResultLimit;
  return {
    recordResultLimit:
      maxEvidenceItems - transcriptResultLimit - memoryResultLimit,
    transcriptResultLimit,
    memoryResultLimit,
  };
}

/**
 * Runs one bounded local search and forwards cancellation to abortable RAG work.
 * Supplemental tools expose exactly one source kind.
 */
export async function searchVisitQuestionEvidence(input: {
  readonly query: string;
  readonly maxEvidenceItems: number;
  readonly sourceKind?: VisitQuestionSearchSource;
  readonly documentsOnly?: boolean;
  readonly store?: EvidenceSearchRuntime['store'];
  readonly repository: VisitQuestionEvidenceRepository;
  readonly rag: VisitQuestionRagPort;
  readonly buildChunks: VisitQuestionChunkBuilder;
  readonly signal?: AbortSignal;
}): Promise<VisitQuestionEvidenceCollection> {
  if (input.signal?.aborted) throw new Error('Evidence search was cancelled.');
  const sourceKind = input.sourceKind;
  const limits =
    sourceKind === 'reviewed_memory'
      ? {
          recordResultLimit: 1,
          transcriptResultLimit: 1,
          memoryResultLimit: Math.min(
            input.maxEvidenceItems,
            LOCAL_MEMORY_MAX_RESULTS,
          ),
        }
      : sourceKind === 'personal_record'
        ? {
            recordResultLimit: input.maxEvidenceItems,
            transcriptResultLimit: 0,
            memoryResultLimit: 1,
          }
        : visitQuestionEvidenceLimits(input.maxEvidenceItems);
  const buildChunks = input.buildChunks;
  let recordHits = [] as Awaited<ReturnType<LocalE5RagService['search']>>;
  let transcriptHits = [] as Awaited<ReturnType<LocalE5RagService['search']>>;
  let recordSearchTruncated = false;
  let transcriptSearchTruncated = false;
  let memoryPromise:
    ReturnType<typeof searchReviewedMemoryFromStore> | undefined;

  if (sourceKind !== 'reviewed_memory') {
    const chunks = await buildChunks(input.repository, {
      query: input.query,
      ...(input.documentsOnly ? { documentsOnly: true } : {}),
      signal: input.signal,
    });
    if (input.signal?.aborted)
      throw new Error('Evidence search was cancelled.');
    if (input.documentsOnly) {
      const docs = chunks.filter(
        c => c.metadata.evidenceLocator.kind === 'document_range',
      );
      // Retain the bounded SQL browse order even without a lexical match.
      recordSearchTruncated = docs.length > limits.recordResultLimit;
      recordHits = await sqlPageOrder.search(
        input.query,
        docs,
        limits.recordResultLimit,
      );
    } else {
      if (sourceKind === 'personal_record')
        await input.rag.index(chunks, {
          reuseVerifiedVectors: true,
          ...(input.signal ? { signal: input.signal } : {}),
        });
      else
        await input.rag.index(
          chunks,
          input.signal ? { signal: input.signal } : undefined,
        );
      if (input.signal?.aborted)
        throw new Error('Evidence search was cancelled.');
      if (sourceKind !== 'personal_record') {
        // Start independent on-device memory and RAG reads together after indexing.
        memoryPromise = searchReviewedMemoryFromStore(
          input.store,
          input.query,
          limits.memoryResultLimit,
        );
      }
      const recordFilters: HybridSearchOptions = {
        // One shared ranked page lets the last slot contain either clinical or transcript evidence.
        filters: {
          recordTypes:
            sourceKind === 'personal_record'
              ? [...PERSONAL_RECORD_TYPES, 'transcript_segment']
              : PERSONAL_RECORD_TYPES,
        },
        ...(input.signal ? { signal: input.signal } : {}),
      };
      const transcriptFilters: HybridSearchOptions = {
        filters: { recordTypes: ['transcript_segment'] },
        ...(input.signal ? { signal: input.signal } : {}),
      };
      const [recordProbe, transcriptProbe] = await Promise.all([
        input.rag.search(
          input.query,
          chunks,
          limits.recordResultLimit + 1,
          recordFilters,
        ),
        limits.transcriptResultLimit === 0
          ? Promise.resolve([])
          : input.rag.search(
              input.query,
              chunks,
              limits.transcriptResultLimit + 1,
              transcriptFilters,
            ),
      ]);
      recordSearchTruncated = recordProbe.length > limits.recordResultLimit;
      transcriptSearchTruncated =
        transcriptProbe.length > limits.transcriptResultLimit;
      recordHits = recordProbe.slice(0, limits.recordResultLimit);
      transcriptHits = transcriptProbe.slice(0, limits.transcriptResultLimit);
    }
  } else {
    memoryPromise = searchReviewedMemoryFromStore(
      input.store,
      input.query,
      limits.memoryResultLimit,
    );
  }
  if (input.signal?.aborted) throw new Error('Evidence search was cancelled.');

  const memoryResult = memoryPromise
    ? await memoryPromise
    : {
        hits: [] as readonly LocalMemoryHit[],
        truncated: false,
        unavailable: true,
      };
  if (input.signal?.aborted) throw new Error('Evidence search was cancelled.');
  const collection = await createVisitQuestionEvidenceCollection({
    repository: input.repository,
    recordHits,
    transcriptHits,
    memoryHits: memoryResult.hits,
    recordSearchTruncated,
    transcriptSearchTruncated,
    memorySearchTruncated: memoryResult.truncated,
    memoryUnavailable: memoryResult.unavailable,
    ...(sourceKind !== 'personal_record' && !memoryResult.unavailable
      ? { memorySearchQuery: input.query }
      : {}),
    ...limits,
    maxEvidenceItems: input.maxEvidenceItems,
  });
  if (!sourceKind) return collection;
  const items = collection.batch.items.filter(
    item => item.sourceKind === sourceKind,
  );
  const keys = new Set(items.map(visitQuestionEvidenceIdentityKey));
  const metadataByCitation = new Map(
    [...collection.metadataByCitation].filter(([key]) => keys.has(key)),
  );
  const coverage = collection.batch.coverage.filter(
    item => item.sourceKind === sourceKind,
  );
  // An unavailable memory reader still returns typed coverage so the shared runtime fails closed.
  if (sourceKind === 'reviewed_memory' && memoryResult.unavailable) {
    return {
      ...collection,
      batch: {
        items,
        coverage: [
          {
            sourceKind: 'reviewed_memory',
            searchedSourceIds: [],
            gaps: ['Local reviewed memory was unavailable for this search.'],
            truncated: false,
            resultLimit: limits.memoryResultLimit,
            returnedCount: 0,
          },
        ],
        conflicts: [],
      },
      metadataByCitation,
    };
  }

  return {
    ...collection,
    batch: {
      items,
      coverage,
      conflicts:
        sourceKind === 'personal_record' ? collection.batch.conflicts : [],
    },
    metadataByCitation,
  };
}
