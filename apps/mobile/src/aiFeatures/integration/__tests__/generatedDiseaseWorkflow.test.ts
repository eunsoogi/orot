import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import { fitsAnalysisContext } from '@orot/agent-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { modelResponseFixture } from '../../../agent/visitQuestions/testing/modelResponseFixture';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createAiFeatureServices } from '../featureServices';
import { localData, consent, selectionStore } from '../featureServiceFixtures';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';
import {
  makeProvider,
  selectedOption,
} from '../../../agent/visitQuestions/testing/workflowFixtures';

test.each([
  'disease',
  'disease-apple',
  'disease-apple-assets-lost',
  'summary',
] as const)(
  '%s workflow searches a prior answer and saves its actual generated lineage',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(connection.database);
      const conversations = createConversationArtifactStorage(
        connection.database,
      );
      await conversations.createSession(
        'session',
        await conversations.currentGeneration(),
      );
      await conversations.append({
        id: 'private-turn',
        sessionId: 'session',
        createdAt: '2026-10-05T00:00:00.000Z',
        providerId: 'provider',
        modelId: 'model',
        status: 'complete',
        question: 'Synthetic question',
        answer: 'Synthetic history',
        sources: [],
        citations: [],
      });
      await conversations.createSession(
        'other-session',
        await conversations.currentGeneration(),
      );
      await conversations.append({
        id: 'other-turn',
        sessionId: 'other-session',
        createdAt: '2026-10-04T00:00:00.000Z',
        providerId: 'provider',
        modelId: 'model',
        status: 'complete',
        question: 'Synthetic earlier question',
        answer: 'Synthetic earlier history',
        sources: [],
        citations: [],
      });
      const storage = createSymptomSummaryStorage(connection.database);
      const data = Object.assign(localData([]).data, {
        conversationArtifactDiscovery: async (
          registry: import('../evidenceRegistry').LocalEvidenceReferenceRegistry,
        ) =>
          createConversationArtifactDiscovery({
            database: connection.database,
            storage: conversations,
            data,
            registry,
          }),
      });
      const alias = {
        sourceKind: 'generated_artifact',
        sourceId: 's1',
        sourceRevision: 'sr1',
        evidenceId: 'e1',
        evidenceRevision: 'er1',
        locator: { kind: 'local-evidence', token: 'e1' },
        effectiveTime: null,
        reviewState: 'unreviewed',
      };
      const section = {
        title: '이전 결과 검토',
        summary: '이전 AI 결과를 진료에서 검토할 수 있어요.',
        uncertainty: '기록의 구체적인 경과가 부족해요.',
        missingData: [],
        supportingEvidence: ['e1'],
        contraryEvidence: [],
      };
      const outputs = [
        JSON.stringify({
          text: '',
          toolCalls: [
            {
              id: 'records',
              name: 'local-personal-records',
              arguments: { query: 'Synthetic' },
            },
          ],
          finishReason: 'tool_calls',
        }),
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
          value:
            mode === 'summary'
              ? { sections: [section] }
              : { hypotheses: [section] },
          citations: [alias],
        }),
      ];
      const { provider, requests } = makeProvider(outputs);
      const isApple = mode.startsWith('disease-apple');
      // The on-device path runs the real adapter and serializes every workflow
      // phase. Only the SDK's transport result and local records are synthetic.
      const apple = new AppleFoundationModelsProvider({
        getAvailability: async () => ({ status: 'available' }),
        async generate(request) {
          const index = requests.push(request) - 1;
          serializeAppleRequest(request);
          if (mode === 'disease-apple-assets-lost' && index === 2)
            throw Object.assign(new Error('Synthetic private Apple detail.'), {
              code: 'APPLE_MODEL_UNAVAILABLE',
              userInfo: { status: 'unavailable' },
            });
          return modelResponseFixture(outputs[index] ?? '');
        },
        async *stream() {
          throw new Error('Unexpected disease stream');
        },
        cancel() {},
      });
      const { selection, option } = selectedOption(
        isApple
          ? apple
          : { ...provider, searchPublicWeb: publicEvidenceFixture().search },
        isApple ? 'on-device' : 'selected-context-remote',
      );
      const services = createAiFeatureServices(consent, {
        selectedAi: {
          selectionStore: selectionStore(selection),
          loadAppleOption: async () => option,
        },
        loadLocalData: async () => data,
        summaryStorage: async () => storage,
        externalEvidence: { search: async () => ({ status: 'empty' }) },
        externalQueryConsent: { authorize: async () => 'authorized' },
      });
      const route = observeConversationGraph();
      const outcome =
        mode === 'summary'
          ? await services.summarizeSymptoms!()
          : await services.generateDiseaseHypotheses();
      route.expectRoute(
        ['prepareResponder', 'invokeResponder'],
        'orot-native',
        3,
      );
      if (mode === 'disease-apple-assets-lost') {
        expect(outcome).toMatchObject({
          status: 'workflow',
          result: {
            status: 'unavailable',
            providerErrorCode: 'provider_unavailable',
          },
        });
        expect(requests).toHaveLength(3);
        expect(await storage.list()).toEqual([]);
        return;
      }
      if (outcome.status === 'workflow' && outcome.result.status !== 'result')
        throw new Error(JSON.stringify(outcome.result));
      expect(outcome).toMatchObject({
        status: 'workflow',
        result: {
          status: 'result',
          value: { savedSummary: { status: 'saved' } },
        },
      });
      if (
        outcome.status !== 'workflow' ||
        outcome.result.status !== 'result' ||
        outcome.result.value.savedSummary?.status !== 'saved'
      )
        throw new Error('No saved result');
      const saved = await storage.read(outcome.result.value.savedSummary.id);
      expect(saved?.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'generated_conversation',
            id: 'private-turn',
          }),
          expect.objectContaining({
            kind: 'generated_conversation',
            id: 'other-turn',
          }),
        ]),
      );
      expect(JSON.stringify(requests)).not.toContain('private-turn');
      expect(JSON.stringify(requests)).not.toContain('other-turn');
      expect(requests).toHaveLength(3);
      if (mode === 'summary') {
        const writer = requests[2]!;
        expect(fitsAnalysisContext(writer, 8192, 8192)).toBe(true);
        expect(
          writer.messages
            .filter(message => message.role === 'tool')
            .map(message => message.role === 'tool' && message.toolCallId),
        ).toEqual(['records', 'search']);
        expect(writer.tools?.map(tool => tool.name)).toContain(
          'local-conversation-artifacts',
        );
      }
      if (isApple) {
        expect(
          requests.some(request =>
            serializeAppleRequest(request).toolNames.includes(
              'artifact-personal-source',
            ),
          ),
        ).toBe(true);
      }
      const cited = services.resolveSource(
        outcome.result.value.hypotheses[0]!.supportingEvidence[0]!,
      );
      await conversations.deleteSession(
        cited?.sourceId === 'private-turn' ? 'other-session' : 'session',
      );
      expect(await storage.read(saved!.id)).toBeNull();
    } finally {
      jest.restoreAllMocks();
      connection.close();
    }
  },
);
