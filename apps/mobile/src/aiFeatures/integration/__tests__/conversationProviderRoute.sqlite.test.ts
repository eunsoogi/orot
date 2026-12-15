import type {
  ConsentDecision,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  runRagConversationTurn,
  type RagConversationObserver,
} from '../../../ragConversation/service';
import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import { resolveProviderSelection } from '../../../providers/selection/providerSelection';
import { visitRecommendationRequirements } from '../../../providers/selection/options';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { localData } from '../featureServiceFixtures';
import { publicSearchNotice } from '../defaultPublicSearch';
import { readySelection } from '../selectedAiProviderResolution';
import { requireSelectedAi } from '../provider';
import { createRagConversationService } from '../ragConversationService';

afterEach(() => jest.restoreAllMocks());

const question = '안녕하세요';
const answer = '안녕하세요. 무엇이 궁금하신가요?';
const recipient = 'Synthetic conversation recipient';
const modelId = 'synthetic-conversation-model';
const sessionId = 'session';
const id = 'synthetic-turn';
const createdAt = '2026-12-15T00:00:00.000Z';

const scenarios = [
  'answer',
  'denied',
  'cancelled',
  'changed',
  'refused',
  'unavailable',
  'unsupported',
  'no-tools',
  'invalid',
] as const;
type Scenario = (typeof scenarios)[number];

// Only the test selection and its invocation-local consent port know this
// recipient. No production consent, account or provider entry is installed.
function route(scenario: Scenario) {
  const provider = new InMemoryFakeLanguageModelProvider({
    id: 'synthetic-conversation-adapter',
    capabilities: {
      streaming: false,
      toolCalling: scenario !== 'no-tools',
      inputTypes: scenario === 'unsupported' ? ['image'] : ['text'],
    },
    response: {
      text: JSON.stringify({
        type: 'result',
        value: { answerKind: 'conversation', answer },
        citations: scenario === 'invalid' ? ['invented'] : [],
      }),
      finishReason: 'complete',
      toolCalls: [],
    },
    ...(scenario === 'refused'
      ? {
          error: {
            code: 'safety_refusal' as const,
            message: '',
            retryable: false,
          },
        }
      : {}),
  });
  const choice = { providerId: provider.id, modelId };
  const option = {
    modelId,
    provider,
    recipient,
    displayName: provider.displayName,
    privacyBoundary: 'selected-context-remote' as const,
    availability:
      scenario === 'unavailable'
        ? { status: 'unavailable' as const, message: 'Not connected' }
        : { status: 'available' as const },
  };
  return { choice, option, generate: jest.spyOn(provider, 'generate') };
}

test.each(scenarios)(
  'the selected synthetic text adapter can persist only an approved, validated answer (%s)',
  async scenario => {
    const { choice, option, generate } = route(scenario);
    const trace = observeConversationGraph();
    const controller = new AbortController();
    const authorize = jest.fn(
      async (_request: OutboundProcessingRequest): Promise<ConsentDecision> => {
        if (scenario === 'cancelled') controller.abort();
        return scenario === 'denied' ? 'renewal_required' : 'authorized';
      },
    );
    const db = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(db.database);
      const storage = createConversationArtifactStorage(db.database);
      await storage.createSession(sessionId, await storage.currentGeneration());
      await storage.startRequest({
        id,
        sessionId,
        sessionVersion: 0,
        question,
        createdAt,
      });
      const write = jest.fn<
        ReturnType<
          NonNullable<RagConversationObserver['onRetentionCandidate']>
        >,
        Parameters<NonNullable<RagConversationObserver['onRetentionCandidate']>>
      >(async candidate => {
        await storage.append({
          ...candidate,
          id,
          sessionId,
          createdAt,
          status: candidate.status ?? 'complete',
        });
      });
      const data = localData([]).data;
      const search = jest.fn();
      const send = createRagConversationService({
        selectedAi: async () =>
          requireSelectedAi(readySelection(choice, [option])),
        consent: { authorize },
        queryConsent: { authorize: async () => 'denied' },
        externalEvidence: { search },
        loadLocalData: async () => data,
        registry: new LocalEvidenceReferenceRegistry(),
        ragRunner: runRagConversationTurn,
      });
      const result = await send(question, [], controller.signal, {
        expectedConversationModel:
          scenario === 'changed' ? { ...choice, modelId: 'other' } : choice,
        onRetentionCandidate: write,
      });
      expect(search).not.toHaveBeenCalled();
      if (
        scenario === 'unsupported' ||
        scenario === 'no-tools' ||
        scenario === 'unavailable'
      ) {
        expect(authorize).not.toHaveBeenCalled();
        expect(trace.graph).not.toHaveBeenCalled();
        expect(trace.model).not.toHaveBeenCalled();
        expect(
          resolveProviderSelection(
            choice,
            [option],
            visitRecommendationRequirements,
          ),
        ).toMatchObject({
          ok: false,
          reason:
            scenario === 'unavailable'
              ? 'provider-unavailable'
              : 'missing-capability',
        });
      }
      if (scenario === 'answer') {
        const displayed = answer + '\n\n' + publicSearchNotice('unavailable');
        expect(result).toMatchObject({
          status: 'answer',
          answer: displayed,
          citations: [],
        });
        trace.expectRoute(
          ['prepareResponder', 'invokeResponder'],
          'orot-native',
        );
        expect(authorize).toHaveBeenCalledTimes(1);
        expect(authorize.mock.calls[0]?.[0]).toMatchObject({
          ...choice,
          recipient,
          remoteProcessing: true,
          consentScope: { purpose: 'record_conversation' },
          payload: generate.mock.calls[0]?.[0],
        });
        expect(generate).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledTimes(1);
        const dispatch = generate.mock.invocationCallOrder[0]!;
        expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(dispatch);
        expect(trace.model.mock.invocationCallOrder[0]).toBeLessThan(dispatch);
        expect(write.mock.invocationCallOrder[0]).toBeGreaterThan(dispatch);
        expect(await storage.read(id)).toMatchObject({
          ...choice,
          answer: displayed,
          question,
          status: 'complete',
          sources: [],
          citations: [],
        });
      } else {
        expect(result.status).toBe('failure');
        if (scenario === 'denied')
          expect(result).toMatchObject({ kind: 'consent_required' });
        if (scenario === 'cancelled')
          expect(result).toMatchObject({ kind: 'cancelled' });
        if (scenario === 'refused')
          expect(result).toMatchObject({ kind: 'provider_refused' });
        if (scenario === 'invalid') expect(generate).toHaveBeenCalled();
        else
          expect(generate).toHaveBeenCalledTimes(
            scenario === 'refused' ? 1 : 0,
          );
        expect(write).not.toHaveBeenCalled();
        expect(await storage.read(id)).toBeNull();
      }
    } finally {
      db.close();
    }
  },
);
