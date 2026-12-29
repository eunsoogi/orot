import '../../../../test-support/mocks/memoryDatabase';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { providerSuccess, providerFailure } from '@orot/model-runtime';
import { createChatGPTSelectionOptions } from '../../../providers/selection/options';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createRagConversationService } from '../ragConversationService';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  mockGroundedPossibilityGeneration,
  possibilityTextResult,
} from '../testSupport/possibilityLiveProviderFixture';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import {
  localData,
  memoryTransportFixture,
} from '../testSupport/featureServiceFixtures';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

/** Actual live service, graph and SQLite; provider content and local records are synthetic. */
test.each([
  'unavailable',
  'checked-empty',
  'grounded',
  'grounded-denied',
  'grounded-changed',
  'grounded-internal_error',
  'grounded-malformed_response',
  'grounded-unexpected',
  'grounded-unoffered',
  'unexpected',
  'cancelled',
] as const)(
  'preserves the live possibility boundary after opening (%s)',
  async mode => {
    await withMigratedDatabase(async opened => {
      jest
        .mocked(openLocalAgentMemoryDatabase)
        .mockResolvedValue(opened.database);
      const artifacts = createConversationArtifactStorage(opened.database);
      await artifacts.createSession(
        'session',
        await artifacts.currentGeneration(),
      );
      const identity = {
        requestId: 'request',
        sessionId: 'session',
        sessionVersion: 0,
      };
      const question = '검토할 가능성과 부족한 정보를 설명해 주세요.';
      await artifacts.startRequest({
        ...identity,
        id: identity.requestId,
        question,
        createdAt: '2026-11-16T00:00:00.000Z',
      });
      const checkedEmpty = mode === 'checked-empty';
      const grounded = mode.startsWith('grounded');
      const f = publicEvidenceFixture();
      const controller = new AbortController();
      f.search.mockResolvedValue(
        providerFailure({
          code: 'provider_unavailable',
          message: 'synthetic',
          retryable: true,
        }),
      );
      if (
        mode === 'grounded-internal_error' ||
        mode === 'grounded-malformed_response'
      )
        f.search.mockResolvedValue(
          providerFailure({
            code:
              mode === 'grounded-internal_error'
                ? 'internal_error'
                : 'malformed_response',
            message: 'synthetic',
            retryable: false,
          }),
        );
      if (mode.endsWith('unexpected'))
        f.search.mockRejectedValue(new Error('synthetic unknown dispatch'));
      if (mode === 'cancelled')
        f.search.mockImplementation(async () => {
          controller.abort();
          return providerFailure({
            code: 'provider_unavailable',
            message: 'synthetic',
            retryable: true,
          });
        });
      const generate = jest
        .fn()
        .mockResolvedValueOnce(
          possibilityTextResult('요청하신 가능성과 확인할 정보를 살펴볼게요.'),
        )
        .mockResolvedValueOnce(possibilityTextResult('ALLOW'))
        .mockResolvedValue(
          possibilityTextResult(
            JSON.stringify({
              type: 'result',
              value: {
                answerKind: 'conversation',
                answer: '어떤 증상이 있었는지 알려주시겠어요?',
              },
              citations: [],
            }),
          ),
        );
      if (checkedEmpty) {
        generate.mockResolvedValueOnce(
          providerSuccess({
            text: '',
            finishReason: 'tool_calls' as const,
            toolCalls: [
              {
                id: 'local-read',
                name: 'local-personal-records',
                arguments: { query: '기록 내용' },
              },
            ],
          }),
        );
      }
      if (grounded) mockGroundedPossibilityGeneration(generate);
      if (mode === 'grounded-unoffered')
        generate.mockResolvedValueOnce(
          providerSuccess({
            text: '',
            finishReason: 'tool_calls' as const,
            toolCalls: [{ id: 'other', name: 'unoffered-tool', arguments: {} }],
          }),
        );
      // A remote ChatGPT choice must not inherit the legacy on-device 4K
      // option from the shared synthetic public-search fixture.
      const [chatGPT] = createChatGPTSelectionOptions('synthetic', [
        { slug: f.selected.modelId, displayName: 'Synthetic ChatGPT' },
      ]);
      const provider = {
        ...chatGPT!.provider,
        generate,
        searchPublicWeb: f.search,
        stream: undefined,
        capabilities: { ...chatGPT!.provider.capabilities, streaming: false },
      };
      const selected = {
        ...f.selected,
        provider,
        option: { ...chatGPT!, provider },
      };
      const transportFixture = memoryTransportFixture();
      const local = localData(grounded ? transportFixture.records : []);
      const data = local.data;
      if (mode === 'grounded-denied' || mode === 'grounded-changed') {
        f.authorize.mockImplementation(async request => {
          const hasMemory = JSON.stringify(request.payload).includes(
            '기억 내용 1',
          );
          if (!hasMemory) return 'authorized';
          if (mode === 'grounded-denied') return 'renewal_required';
          local.replaceMemoryRecords([]);
          return 'authorized';
        });
      }
      data.openConversationArtifactStorage = async () => artifacts;
      const send = createRagConversationService({
        selectedAi: async () => selected,
        consent: f.consent,
        queryConsent: { authorize: async () => 'authorized' },
        externalEvidence: {
          search: jest.fn(async () => ({ status: 'empty' as const })),
        },
        loadLocalData: async () => data,
        registry: new LocalEvidenceReferenceRegistry(),
        ragRunner: runRagConversationTurn,
      });
      const events: unknown[] = [];
      const result = await send(
        question,
        [],
        controller.signal,
        {
          inputOrigin: 'shortcut',
          retentionRequestId: identity.requestId,
          retentionSession: {
            id: identity.sessionId,
            version: identity.sessionVersion,
          },
          openWorkflowContinuation: (owner, reconstruct) =>
            artifacts.openWorkflowContinuation(owner, reconstruct),
          onWorkflowPauseController: () => {},
          onWorkflowPaused: async () => false,
          onTaskStreamEvent: event => events.push(event),
        },
        { intent: 'possibilities', entryKey: 'synthetic-possibility' },
      );
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'initial_response' }),
      );
      if (mode === 'grounded-denied' || mode === 'grounded-changed') {
        expect(result).toMatchObject({
          status: 'failure',
          kind:
            mode === 'grounded-denied' ? 'consent_required' : 'stale_evidence',
        });
        expect(generate).toHaveBeenCalledTimes(3);
      } else if (grounded && mode !== 'grounded-unexpected') {
        expect(result).toMatchObject({
          status: 'answer',
          // The reviewed memory and the note saved from conversation.
          citations: transportFixture.records.map(() =>
            expect.objectContaining({ sourceKind: 'reviewed_memory' }),
          ),
        });
        expect(generate).toHaveBeenCalledTimes(
          mode === 'grounded-unoffered' ? 5 : 4,
        );
        transportFixture.assertScoped(
          generate.mock.calls,
          f.authorize.mock.calls,
        );
      } else if (checkedEmpty) {
        // The validated workflow held no evidence. Keep clarification honest:
        // neither a generated result nor provider-authored prose is accepted.
        expect(result).toEqual({ status: 'no_evidence' });
        expect(await artifacts.read(identity.requestId)).toBeNull();
        expect(generate).toHaveBeenCalledTimes(4);
      } else if (mode === 'unavailable') {
        expect(result).toMatchObject({
          status: 'answer',
          answer: expect.stringContaining(
            '어떤 증상이 있었는지 알려주시겠어요?',
          ),
          citations: [],
        });
        expect(generate).toHaveBeenCalledTimes(3);
      } else {
        expect(result).toEqual({
          status: 'failure',
          kind: mode === 'cancelled' ? 'cancelled' : 'unavailable',
        });
        expect(generate).toHaveBeenCalledTimes(2);
      }
      expect(f.search).toHaveBeenCalledTimes(1);
    });
  },
);
