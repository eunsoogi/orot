import { localConversationMemoryIdPrefix } from '@orot/storage';
import type {
  AgentMemoryStorageAdapter,
  PersistedMemoryRecord,
} from '@orot/agent-memory';
import type { EvidenceChunk } from '@orot/rag';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import type { ProviderSelectionStore } from '../../../providers/selection/types';
import type { LocalHealthEvidenceInventory } from '../../../healthEvidence/localEvidenceRepository';
import type {
  ExecutionConsentPort,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import type { AiFeatureLocalData } from '../localData';

export const apple = createAppleSelectionOption('available', 4096);
export const consent = {
  authorize: jest.fn(async () => 'authorized' as const),
} as MultiAgentWorkflowOptions['consent'];

export const completeInventory: LocalHealthEvidenceInventory = {
  inventoryComplete: true,
  availableKinds: [],
  queriedKinds: [],
  unsupportedKinds: [],
  truncatedKinds: [],
  records: [],
  recordCount: 0,
};

export function candidatesForInventory(
  inventory: LocalHealthEvidenceInventory,
) {
  const { records, recordCount, ...catalog } = inventory;
  return {
    catalog: { ...catalog, totalRecordCount: recordCount },
    candidates: records,
    dependencies: [],
    hasMoreCandidates: false,
  };
}

export const completeCandidates = candidatesForInventory(completeInventory);

/** Integration runners explicitly request evidence, like the provider tool-call boundary. */
export async function searchFixtureEvidence(
  workflow: Pick<MultiAgentWorkflowOptions, 'execution' | 'tools'>,
  sourceKind: 'reviewed_memory' | 'personal_record' = 'reviewed_memory',
) {
  const tool = workflow.tools.find(value => value.sourceKind === sourceKind);
  if (!tool) throw new Error('Missing fixture evidence tool.');
  const result = await tool.search({
    operationRunId: workflow.execution.operationRunId,
    operationKey: 'tool-1',
    input: { query: '기록 내용' },
    allowedScope: { sourceKinds: [sourceKind] },
    resultLimit: 8,
    maxPayloadBytes: 64 * 1024,
    signal: new AbortController().signal,
  });
  if ('status' in result) throw new Error('Unexpected external consent.');
  return result;
}

export function memoryRecord(index: number): PersistedMemoryRecord {
  return {
    id: `memory-private-${index}`,
    text: `기억 내용 ${index}, source-private-${index}`,
    tags: ['preference'],
    entities: [],
    vector: new Float32Array([0.1]),
    importance: 0.8,
    meta: {
      memoryKey: `memory-key-${index}`,
      kind: 'preference',
      provenance: {
        sourceIds: [`source-private-${index}`],
        reviewState: 'user_confirmed',
      },
    },
    createdAt: Date.UTC(2026, 0, index + 1),
    reinforcements: 0,
  } as unknown as PersistedMemoryRecord;
}

/** Adds a synthetic note saved from conversation to an evidence transport fixture. */
export function memoryTransportFixture() {
  const positive = memoryRecord(1);
  const sourceId =
    localConversationMemoryIdPrefix + 'synthetic-outbound-shortcut';
  const key = 'manual-history-memory:' + sourceId;
  const note = {
    ...positive,
    id: 'synthetic-local-note',
    text: 'Synthetic private shortcut note',
    meta: { ...positive.meta, memoryKey: key },
  };
  return {
    records: [positive, note],
    assertScoped(requests: unknown, consentRequests: unknown) {
      const outbound = JSON.stringify(requests);
      const disclosure = JSON.stringify(consentRequests);
      expect(outbound).toContain('기억 내용 1');
      expect(outbound).toContain(note.text);
      for (const privateValue of [key, sourceId]) {
        expect(outbound).not.toContain(privateValue);
        expect(disclosure).not.toContain(privateValue);
      }
    },
  };
}

export function selectionStore(
  selection: { providerId: string; modelId: string } | null,
): ProviderSelectionStore {
  return {
    load: jest.fn(async () => selection),
    save: jest.fn(),
    clear: jest.fn(),
    // The production store reports a change of the saved choice this way.
    liveWitness: () => () => true,
  } as ProviderSelectionStore;
}

export function localData(records: readonly PersistedMemoryRecord[]): {
  readonly data: AiFeatureLocalData;
  readonly searchedChunks: EvidenceChunk[][];
  readonly indexedChunks: EvidenceChunk[][];
  readonly eventOrder: string[];
  replaceMemoryRecords(records: readonly PersistedMemoryRecord[]): void;
} {
  let currentRecords = [...records];
  const searchedChunks: EvidenceChunk[][] = [];
  const indexedChunks: EvidenceChunk[][] = [];
  const eventOrder: string[] = [];
  const rag = {
    index: jest.fn(async (chunks: readonly EvidenceChunk[]) => {
      indexedChunks.push([...chunks]);
      eventOrder.push('index');
    }),
    search: jest.fn(
      async (_query: string, chunks: readonly EvidenceChunk[]) => {
        searchedChunks.push([...chunks]);
        eventOrder.push('search');
        return chunks.map(chunk => ({ chunk, score: 1 })) as never;
      },
    ),
  };
  const memoryStorage: Pick<AgentMemoryStorageAdapter, 'listRecords'> = {
    listRecords: jest.fn(async () => [...currentRecords]),
  };
  // Route tests use a small in-memory session port; storage semantics have separate SQLite coverage.
  const sessions = new Map<string, number>();
  const conversationStorage = {
    currentGeneration: async () => 0,
    createSession: async (id: string) => {
      sessions.set(id, 0);
    },
    activeSessionVersion: async (id: string) => sessions.get(id) ?? null,
    append: async () => undefined,
    startRequest: async () => undefined,
    interruptRequest: async () => undefined,
    appendToolEvent: async () => undefined,
    recoverInterruptedToolEvents: async () => undefined,
    interruptRecoveredRequests: async () => undefined,
    listInterruptedRequests: async () => [],
    invalidatePreview: async () => 1,
    preparePreview: async () => false,
    writePreview: async () => false,
    readInterruptedPreview: async () => null,
    readToolTurns: async () => [],
    removeOwnedSession: async (id: string) => {
      sessions.delete(id);
      return [];
    },
    deleteSession: async (id: string) => {
      sessions.delete(id);
    },
  };
  return {
    searchedChunks,
    indexedChunks,
    eventOrder,
    replaceMemoryRecords(nextRecords) {
      currentRecords = [...nextRecords];
    },
    data: {
      repository: { readRecord: jest.fn(async () => null) } as never,
      manualHistory: { getEvidence: jest.fn(async () => null) } as never,
      readManualHistoryCandidates: jest.fn(async () => ({
        candidates: [],
        hasMoreCandidates: false,
      })),
      rag: rag as never,
      memoryStorage,
      readCandidates: jest.fn(async () => completeCandidates),
      findSavedRecordings: jest.fn(async () => []),
      loadCurrentChunks: jest.fn(async () => []),
      findIdentifiers: jest.fn(async () => []),
      loadStaleArtifacts: jest.fn(async () => []),
      loadMemoryRecords: jest.fn(async () => [...currentRecords]),
      openConversationArtifactStorage: async () => conversationStorage as never,
    },
  };
}

/** The app takes the consent only from Settings and never asks during a run. */
export function settingsOnlyConsent(
  authorize: ExecutionConsentPort['authorize'] = async () => 'authorized',
): ExecutionConsentPort {
  const port = { authorize };
  markSettingsOnlyExecutionConsent(port);
  return port;
}
