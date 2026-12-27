import '../../../../test-support/mocks/memoryDatabase';
import { installProviderDiagnosticsBridge } from '../../../../test-support/providerDiagnosticsBridge';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createRagConversationService } from '../ragConversationService';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { parsePossibilityConversationReport } from '../../../ragConversation/conversationReportTemplate';
import { assertPossibilityTransportFailure } from '../testSupport/possibilityTransportFailureFixture';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import { possibilityTransportFixture } from '../testSupport/possibilityTransportFixture';
import {
  localData,
  memoryTransportFixture,
} from '../testSupport/featureServiceFixtures';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

// The native transport emits scripted packets only. JS provider mapping, consent,
// durable graph, evidence validation and protected SQLite storage are production code.
test.each([
  ['complete', 'synthetic-model-a'],
  ['complete', 'synthetic-model-b'],
  ['denied', 'synthetic-model-a'],
  ['invalid-citation', 'synthetic-model-a'],
  ['revised-final', 'synthetic-model-a'],
  ['revised-tool-final', 'synthetic-model-b'],
  ['revised-tool-invalid-schema', 'synthetic-model-a'],
  ['revised-tool-transport', 'synthetic-model-a'],
  ['revised-tool-selection-changed', 'synthetic-model-b'],
  ['revised-tool-unfinished-call', 'synthetic-model-a'],
  ['transport-final', 'synthetic-model-a'],
  ['native-malformed-final', 'synthetic-model-a'],
] as const)(
  'runs the possibility request across the native contract (%s, %s)',
  async (mode, modelId) => {
    const opened = openSqliteTestDatabase(':memory:');

    const report = jest.fn();
    const restoreDiagnostics = installProviderDiagnosticsBridge(report);
    try {
      await prepareBorrowedDatabase(opened.database);
      jest
        .mocked(openLocalAgentMemoryDatabase)
        .mockResolvedValue(opened.database);
      const artifacts = createConversationArtifactStorage(opened.database);
      await artifacts.createSession(
        'session',
        await artifacts.currentGeneration(),
      );
      const createdAt = '2026-11-17T00:00:00.000Z';
      const question = '가능성과 부족한 정보를 정리해 주세요.';
      await artifacts.startRequest({
        id: 'request',
        sessionId: 'session',
        sessionVersion: 0,
        question,
        createdAt,
      });
      const { selected, bridge, search, evidenceCounts, toolMode } =
        await possibilityTransportFixture(mode, modelId);
      const f = publicEvidenceFixture();
      f.authorize.mockImplementation(async request =>
        mode === 'denied' &&
        request.consentScope?.purpose === 'public_web_search'
          ? 'renewal_required'
          : 'authorized',
      );
      const memory = memoryTransportFixture();
      if (toolMode) {
        const memoryStorage = new SqlCipherAgentMemoryStorage(opened.database);
        for (const record of memory.records) await memoryStorage.append(record);
      }
      const data = localData(toolMode ? memory.records : []).data;
      data.openConversationArtifactStorage = async () => artifacts;
      const send = createRagConversationService({
        selectedAi: async () => selected,
        consent: f.consent,
        queryConsent: { authorize: async () => 'authorized' },
        externalEvidence: {
          search: async () => ({ status: 'empty' as const }),
        },
        loadLocalData: async () => data,
        registry: new LocalEvidenceReferenceRegistry(),
        ragRunner: runRagConversationTurn,
      });
      const events: unknown[] = [];
      const failure = jest.fn();
      const retain = jest.fn(artifacts.append);
      const result = await send(
        question,
        [],
        new AbortController().signal,
        {
          ...(toolMode ? { inputOrigin: 'shortcut' as const } : {}),
          ...(mode === 'revised-tool-selection-changed'
            ? {
                expectedConversationModel: {
                  providerId: selected.provider.id,
                  modelId,
                  // Retire the selection after the selected model requests a local tool.
                  isCurrent: () => bridge.started.length < 3,
                },
              }
            : {}),
          retentionRequestId: 'request',
          retentionSession: { id: 'session', version: 0 },
          openWorkflowContinuation: (owner, reconstruct) =>
            artifacts.openWorkflowContinuation(owner, reconstruct),
          onWorkflowPauseController: () => {},
          onWorkflowPaused: async () => false,
          onTaskStreamEvent: event => events.push(event),
          onRetentionFailure: failure,
          onRetentionCandidate: async (candidate, signal) =>
            retain(
              {
                ...candidate,
                id: 'request',
                sessionId: 'session',
                createdAt,
                status: candidate.status ?? 'complete',
              },
              signal,
            ),
        },
        { intent: 'possibilities', entryKey: 'synthetic' },
      );
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'initial_response' }),
      );
      if (mode === 'revised-tool-selection-changed') {
        expect(result).toEqual({
          status: 'failure',
          kind: 'provider_configuration',
        });
        expect(bridge.started).toHaveLength(3);
        expect(retain).not.toHaveBeenCalled();
        expect(await artifacts.read('request')).toBeNull();
        return;
      }
      if (
        mode === 'revised-tool-invalid-schema' ||
        mode === 'revised-tool-transport'
      ) {
        expect(result).toMatchObject({
          status: 'failure',
          kind:
            mode === 'revised-tool-invalid-schema'
              ? 'validation_failed'
              : 'provider_unavailable',
        });
        expect(await artifacts.read('request')).toBeNull();
        expect(bridge.started).toHaveLength(
          mode === 'revised-tool-invalid-schema' ? 5 : 4,
        );
        expect(failure).not.toHaveBeenCalled();
        return;
      }
      if (mode === 'revised-tool-unfinished-call') {
        assertPossibilityTransportFailure(result, false, report);
        // The streamed call was only a preview: its tool never read the memory,
        // no output returned to the model, and nothing was saved.
        expect(data.loadMemoryRecords).not.toHaveBeenCalled();
        expect(bridge.started).toHaveLength(3);
        expect(JSON.stringify(bridge.started)).not.toMatch(
          /function_call_output|기억 내용 1/,
        );
        expect(retain).not.toHaveBeenCalled();
        expect(await artifacts.read('request')).toBeNull();
        return;
      }
      if (mode === 'transport-final' || mode === 'native-malformed-final') {
        assertPossibilityTransportFailure(
          result,
          mode === 'transport-final',
          report,
        );
        expect(await artifacts.read('request')).toBeNull();
        expect(bridge.started).toHaveLength(3);
        return;
      }
      if (mode === 'revised-tool-final') {
        expect(result.status).toBe('answer');
        expect(failure).not.toHaveBeenCalled();
        const saved = await artifacts.read('request');
        expect(retain).toHaveBeenCalledTimes(1);
        expect(saved?.modelId).toBe(modelId);
        expect(
          parsePossibilityConversationReport(saved?.answer ?? '')?.sections,
        ).toHaveLength(5);
        expect(JSON.stringify(saved)).toContain('최종 합성 기억 관찰입니다.');
        expect(JSON.stringify(saved)).not.toContain(
          '아직 끝나지 않은 미리보기',
        );
        expect(saved?.citations).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ sourceKind: 'reviewed_memory' }),
          ]),
        );
        expect(bridge.started).toHaveLength(4);
        expect(bridge.started.map(({ request }) => request.model)).toEqual(
          Array(4).fill(modelId),
        );
        expect(data.loadMemoryRecords).toHaveBeenCalledTimes(1);
        memory.assertScoped(bridge.started, f.authorize.mock.calls);
        expect(f.authorize).toHaveBeenCalled();
        expect(search).toHaveBeenCalledTimes(1);
        return;
      }
      if (mode === 'complete' || mode === 'revised-final') {
        expect(result.status).toBe('answer');
        expect(failure).not.toHaveBeenCalled();
        const saved = await artifacts.read('request');
        expect(saved?.answer).not.toContain('아직 끝나지 않은 미리보기');
        expect(saved).toMatchObject({
          entryIntent: 'possibilities',
          answer: expect.stringContaining('합성 공개 자료'),
          citations: [
            expect.objectContaining({ sourceKind: 'external_medical' }),
          ],
        });
      } else if (mode === 'denied') {
        expect(result).toMatchObject({ status: 'answer', citations: [] });
        expect(await artifacts.read('request')).toMatchObject({
          citations: [],
        });
      } else {
        expect(result).toMatchObject({
          status: 'failure',
          kind: 'validation_failed',
        });
        expect(await artifacts.read('request')).toBeNull();
      }
      expect(bridge.started).toHaveLength(3);
      expect(bridge.started.map(({ request }) => request.model)).toEqual([
        modelId,
        modelId,
        modelId,
      ]);
      expect(evidenceCounts).toEqual(mode === 'denied' ? [0] : [1]);
      expect(search).toHaveBeenCalledTimes(mode === 'denied' ? 0 : 1);
    } finally {
      jest.restoreAllMocks();
      restoreDiagnostics();
      opened.close();
    }
  },
);
