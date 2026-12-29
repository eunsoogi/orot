import { isUnavailableReadCoverage } from '@orot/agent-runtime';
import { acceptsLocalPublicSearchFallback } from '../../../ragConversation/publicSearchFallback';
import { createLocalEvidenceSearchTool } from '../evidenceSearchTool';
import { createLocalEvidenceSnapshot } from '../evidenceSnapshot';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { LOCAL_SEARCH_FAILURE_GAP } from '../observeLocalSearchFailures';
import {
  permitsPublicSearchFallback,
  publicSearchFailureGaps,
} from '../publicSearchFailure';
import { conversationPublicSearchPlan } from '../conversationPublicSearchPlan';
import { runWithDiseaseConversationPhotos } from '../diseaseConversationEvidence';

const personalItem = {
  sourceKind: 'personal_record' as const,
  sourceId: 'obs-1',
  sourceRevision: 'srev-1',
  evidenceId: 'ev-1',
  evidenceRevision: 'rev-1',
  locator: { recordId: 'obs-1' },
  effectiveTime: '2026-04-10T09:00:00Z',
  reviewState: 'reviewed' as const,
  content: 'Synthetic heart rate observation',
};

describe('optional evidence fallback for reviewed memory and public web search', () => {
  test('marks fully excluded reviewed_memory snapshot coverage as a non-blocking unavailable read', async () => {
    const registry = new LocalEvidenceReferenceRegistry();
    const snapshot = await createLocalEvidenceSnapshot({
      records: [],
      repository: {} as never,
      persistedChunks: [],
      loadCurrentPersistedChunks: async () => [],
      staleArtifacts: [],
      loadCurrentStaleArtifacts: async () => [],
      inventory: {
        inventoryComplete: true,
        availableKinds: ['health_observation'],
        queriedKinds: ['health_observation'],
        unsupportedKinds: [],
        truncatedKinds: [],
      },
      memoryRecords: [
        {
          id: 'bad-mem-1',
          text: 'Malformed memory without valid provenance',
          vector: new Float32Array(),
          tags: [],
          entities: [],
          importance: 0.5,
          meta: { kind: 'invalid' as never },
          createdAt: Date.parse('2026-04-10T09:00:00Z'),
          reinforcements: 0,
        },
      ],
      memoryStorage: { listRecords: async () => [] },
      registry,
    });
    const memoryCoverage = snapshot.coverage.find(
      entry => entry.sourceKind === 'reviewed_memory',
    );
    expect(memoryCoverage).toBeDefined();
    expect(memoryCoverage?.unavailable).toBe(true);
    expect(memoryCoverage?.truncated).toBe(false);
    expect(isUnavailableReadCoverage(memoryCoverage!)).toBe(true);
  });

  test('returns a non-blocking unavailable batch when reviewed_memory search throws while keeping personal_record failures blocking', async () => {
    const failingRag = {
      search: jest.fn(async () => {
        throw new Error('Synthetic vector index outage');
      }),
    };
    const request = {
      operationRunId: 'op-1',
      operationKey: 'tool-1',
      input: { query: 'sleep' },
      allowedScope: {
        sourceKinds: ['personal_record', 'reviewed_memory'] as const,
      },
      resultLimit: 4,
      maxPayloadBytes: 16_000,
      signal: new AbortController().signal,
    };
    const memoryTool = createLocalEvidenceSearchTool({
      id: 'local-reviewed-memory',
      sourceKind: 'reviewed_memory',
      rag: failingRag as never,
      loadSnapshot: async () => {
        throw new Error('Synthetic memory store outage');
      },
    });
    const memoryBatch = await memoryTool.search(request, {});
    expect('coverage' in memoryBatch).toBe(true);
    if ('coverage' in memoryBatch) {
      expect(memoryBatch.coverage[0]?.unavailable).toBe(true);
      expect(memoryBatch.coverage[0]?.truncated).toBe(false);
      expect(isUnavailableReadCoverage(memoryBatch.coverage[0]!)).toBe(true);
      expect(memoryBatch.coverage[0]?.gaps).not.toContain(
        LOCAL_SEARCH_FAILURE_GAP,
      );
    }

    const personalTool = createLocalEvidenceSearchTool({
      id: 'local-personal-records',
      sourceKind: 'personal_record',
      rag: failingRag as never,
      loadSnapshot: async () => {
        throw new Error('Synthetic personal store outage');
      },
    });
    const personalBatch = await personalTool.search(request, {});
    expect('coverage' in personalBatch).toBe(true);
    if ('coverage' in personalBatch) {
      expect(personalBatch.coverage[0]?.unavailable).toBeUndefined();
      expect(personalBatch.coverage[0]?.gaps).toContain(
        LOCAL_SEARCH_FAILURE_GAP,
      );
    }
  });

  test('accepts local public-search fallback alongside a non-blocking unavailable local read', () => {
    const accepted = acceptsLocalPublicSearchFallback(
      { answerKind: 'grounded', answer: 'Supported answer' },
      {
        request: '질병 가능성을 정리해 줘',
        evidence: {
          items: [personalItem],
          coverage: [
            {
              sourceKind: 'personal_record',
              searchedSourceIds: ['obs-1'],
              gaps: [],
              truncated: false,
              resultLimit: 8,
              returnedCount: 1,
            },
            {
              sourceKind: 'reviewed_memory',
              searchedSourceIds: [],
              gaps: ['local_read_unavailable'],
              truncated: false,
              unavailable: true,
              resultLimit: 8,
              returnedCount: 0,
            },
            {
              sourceKind: 'external_medical',
              searchedSourceIds: ['public-web'],
              gaps: [publicSearchFailureGaps.unavailable],
              truncated: false,
              resultLimit: 1,
              returnedCount: 0,
            },
          ],
          conflicts: [],
        },
      } as never,
    );
    expect(accepted).toBe(true);
  });

  test('permits public-search fallback on transient availability errors while keeping refusal and malformed responses blocked', () => {
    expect(
      permitsPublicSearchFallback({
        code: 'provider_unavailable',
        message: '',
        retryable: true,
      }),
    ).toBe(true);
    expect(
      permitsPublicSearchFallback({
        code: 'rate_limited',
        message: '',
        retryable: true,
      }),
    ).toBe(true);
    expect(
      permitsPublicSearchFallback({
        code: 'malformed_response',
        message: '',
        retryable: false,
      }),
    ).toBe(false);
    expect(
      permitsPublicSearchFallback({
        code: 'safety_refusal',
        message: '',
        retryable: false,
      }),
    ).toBe(false);
    expect(
      permitsPublicSearchFallback({
        code: 'invalid_provider',
        message: '',
        retryable: false,
      }),
    ).toBe(false);
  });

  test('omits unused public-search unavailable notice for Possibility when no web tool was attempted', async () => {
    const plan = await conversationPublicSearchPlan({
      external: { tools: [], keySearchUnavailable: false } as never,
      runId: 'run-1',
      question: '질병 가능성을 정리해 줘',
      signal: new AbortController().signal,
      entryIntent: 'possibilities',
    });
    expect(plan.skipNotice).toBe(true);

    const ordinaryPlan = await conversationPublicSearchPlan({
      external: { tools: [], keySearchUnavailable: false } as never,
      runId: 'run-2',
      question: '어제 수면 기록 알려줘',
      signal: new AbortController().signal,
      entryIntent: 'conversation',
    });
    expect(ordinaryPlan.skipNotice).toBe(false);
  });

  test('re-throws AbortError from optional photo preparation before signal flips', async () => {
    const photoAnalysis = require('../../../healthEvidence/conversationPhotoAnalysis');
    const abortError = new Error('internal photo abort');
    abortError.name = 'AbortError';
    jest
      .spyOn(photoAnalysis, 'runWithConversationPhotos')
      .mockRejectedValueOnce(abortError);
    const run = jest.fn(async () => 'text-fallback');
    await expect(
      runWithDiseaseConversationPhotos({
        selected: {} as never,
        signal: new AbortController().signal,
        run,
        stale: v => v,
      }),
    ).rejects.toThrow('internal photo abort');
    expect(run).not.toHaveBeenCalled();
  });
});
