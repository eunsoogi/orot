import type { PersonalEvidenceScopeProof } from '../../healthEvidence/scopedPersonalEvidenceRead';
import { t } from '../../i18n';
import type { ReadValidationChunks } from './evidenceValidationContext';
import type { HealthEvidenceInventory } from '../../healthEvidence/coverage';
import type { EvidenceBatch, EvidenceItem } from '@orot/agent-runtime';
import type {
  AgentMemoryStorageAdapter,
  PersistedMemoryRecord,
} from '@orot/agent-memory';
import type { EvidenceChunk } from '@orot/rag';
import type {
  LocalHealthEvidenceRecord,
  LocalHealthEvidenceRepository,
} from '../../healthEvidence/localEvidenceRepository';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  buildMemoryEvidence,
  registerMemoryIdentifiers,
} from './memoryEvidence';
import { buildPersonalEvidence } from './personalEvidence';
import type { StaleEvidenceArtifact } from './localData';
import type { ManualHistoryEvidence } from '@orot/domain';
import type { ManualHistoryRepository } from '@orot/storage';
import { buildManualHistoryEvidence } from './manualHistoryEvidence';
import type { UnloadedSources } from '../../healthEvidence/unloadedSources';

export interface LocalEvidenceSnapshot {
  /** Internal typed rows for bounded overview projection; never serialized to a provider. */
  readonly personalRecords?: ReadonlyMap<string, LocalHealthEvidenceRecord>;
  readonly inventory: HealthEvidenceInventory;
  readonly items: readonly EvidenceItem[];
  readonly chunks: readonly EvidenceChunk[];
  readonly coverage: EvidenceBatch['coverage'];
  readonly gaps: readonly string[];
  batchFor(items: readonly EvidenceItem[], resultLimit: number): EvidenceBatch;
}

/** Says that entries without a date exist and are not in the period, and no more. */
export const undatedEntriesLeftOut = 'undated_entries_not_in_requested_period';

export function localEvidenceKey(value: {
  readonly sourceId: string;
  readonly evidenceId: string;
}): string {
  return `${value.sourceId}\u0000${value.evidenceId}`;
}

function inventoryGaps(inventory: HealthEvidenceInventory): string[] {
  return inventory.inventoryComplete
    ? []
    : ['일부 로컬 자료를 안전하게 검색하지 못했어요.'];
}

export async function createLocalEvidenceSnapshot(input: {
  readonly inventory: HealthEvidenceInventory;
  readonly records: readonly LocalHealthEvidenceRecord[];
  readonly candidateRecords?: readonly LocalHealthEvidenceRecord[];
  readonly unloadedSources?: UnloadedSources;
  readonly manualHistoryCandidates?: readonly ManualHistoryEvidence[];
  readonly hasMoreCandidates?: boolean;
  /** App-authored reasons that imported documents were limited; never document text. */
  readonly documentNotes?: readonly string[];
  /** A matching history entry without a date was left out of the period. */
  readonly undatedHistoryLeftOut?: boolean;
  /** The read is bound to a period that names its calendar days. */
  readonly calendarDates?: boolean;
  readonly persistedChunks: readonly EvidenceChunk[];
  readonly loadCurrentPersistedChunks: () => Promise<readonly EvidenceChunk[]>;
  readonly loadCurrentPersistedChunksFor?: ReadValidationChunks;
  readonly staleArtifacts: readonly StaleEvidenceArtifact[];
  readonly loadCurrentStaleArtifacts: () => Promise<
    readonly StaleEvidenceArtifact[]
  >;
  readonly repository: LocalHealthEvidenceRepository;
  readonly manualHistory?: Pick<ManualHistoryRepository, 'getEvidence'>;
  readonly memoryRecords: readonly PersistedMemoryRecord[];
  readonly personalRecordsOnly?: boolean;
  readonly memoryStorage: Pick<AgentMemoryStorageAdapter, 'listRecords'>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly scopeCurrent?: PersonalEvidenceScopeProof;
}): Promise<LocalEvidenceSnapshot> {
  // Register both stores before serializing any content so cross-record IDs are redacted too.
  registerMemoryIdentifiers(input.memoryRecords, input.registry);
  const personal = buildPersonalEvidence(input);
  const manualHistoryCandidates = input.manualHistoryCandidates ?? [];
  if (manualHistoryCandidates.length > 0 && !input.manualHistory) {
    throw new Error('Manual history freshness validation is unavailable.');
  }
  const manualHistory = input.manualHistory
    ? buildManualHistoryEvidence({
        candidates: manualHistoryCandidates,
        repository: input.manualHistory,
        registry: input.registry,
        calendarDates: input.calendarDates,
        scopeCurrent: input.scopeCurrent,
      })
    : { items: [], chunks: [] };
  const memory = input.personalRecordsOnly
    ? { items: [], chunks: [], excludedCount: 0 }
    : await buildMemoryEvidence({
        records: input.memoryRecords,
        storage: input.memoryStorage,
        registry: input.registry,
      });
  const items = [...personal.items, ...manualHistory.items, ...memory.items];
  const chunks = [
    ...personal.chunks,
    ...manualHistory.chunks,
    ...memory.chunks,
  ];
  const memoryGaps =
    memory.excludedCount > 0
      ? [t('ragConversation.unreadSource.memoryPartlyExcluded')]
      : [];
  const personalGaps = [
    ...inventoryGaps(input.inventory),
    ...(input.documentNotes ?? []),
    ...(input.undatedHistoryLeftOut ? [undatedEntriesLeftOut] : []),
  ];
  const gaps = [...personalGaps, ...memoryGaps];
  const forSource = (sourceKind: EvidenceItem['sourceKind']) =>
    items.filter(item => item.sourceKind === sourceKind);
  const coverage: EvidenceBatch['coverage'] = [
    {
      sourceKind: 'personal_record',
      searchedSourceIds: [
        ...new Set(forSource('personal_record').map(item => item.sourceId)),
      ],
      gaps: personalGaps,
      truncated:
        !input.inventory.inventoryComplete || Boolean(input.hasMoreCandidates),
      ...(input.inventory.inventoryComplete
        ? { selectionMethod: 'ranked_retrieval' as const }
        : {}),
      resultLimit: 8,
      returnedCount: 0,
    },
    ...(!input.personalRecordsOnly
      ? (() => {
          const memoryIds = [
            ...new Set(forSource('reviewed_memory').map(item => item.sourceId)),
          ];
          // When every reviewed memory record was excluded, mark the optional
          // memory coverage as a non-blocking unavailable read instead of
          // blocking valid personal health records as insufficient. When some
          // reviewed memories remain valid, keep those ranked memories non-blocking
          // and state the exclusion as a limitation of that read.
          const allExcluded =
            memory.excludedCount > 0 && memoryIds.length === 0;
          return [
            {
              sourceKind: 'reviewed_memory' as const,
              searchedSourceIds: memoryIds,
              gaps: allExcluded ? memoryGaps : [],
              truncated: false,
              ...(memoryGaps.length && !allExcluded
                ? { limitations: memoryGaps }
                : {}),
              ...(allExcluded
                ? { unavailable: true as const }
                : { selectionMethod: 'ranked_retrieval' as const }),
              resultLimit: 8,
              returnedCount: 0,
            },
          ];
        })()
      : []),
  ];

  return {
    personalRecords: personal.recordsByEvidenceId,
    inventory: input.inventory,
    items,
    chunks,
    coverage,
    gaps,
    batchFor(selectedItems, resultLimit) {
      if (
        !Number.isInteger(resultLimit) ||
        resultLimit < 1 ||
        resultLimit > 8 ||
        selectedItems.length > resultLimit
      ) {
        throw new RangeError(
          'Evidence selections must fit the multi-agent item limit.',
        );
      }
      const counts = new Map<string, number>();
      for (const item of selectedItems) {
        counts.set(item.sourceKind, (counts.get(item.sourceKind) ?? 0) + 1);
      }
      return {
        items: [...selectedItems],
        coverage: coverage.map(value => ({
          ...value,
          // Only disclose source aliases present in this bounded evidence batch.
          searchedSourceIds: [
            ...new Set(
              selectedItems
                .filter(item => item.sourceKind === value.sourceKind)
                .map(item => item.sourceId),
            ),
          ],
          resultLimit,
          returnedCount: counts.get(value.sourceKind) ?? 0,
        })),
        conflicts: [],
      };
    },
  };
}
