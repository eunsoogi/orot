import { providerFailure, providerSuccess } from '@orot/model-runtime';
import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { bindFeatureEvidenceRevalidation } from '../../aiFeatures/integration/featureServiceExecution';
import { requireSelectedAi } from '../../aiFeatures/integration/provider';
import { readySelection } from '../../providers/selection/selectedAiProviderResolution';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { conversationExternalEvidence } from '../../conversationTools/conversationExternalEvidence';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  apple,
  localData,
} from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { runRagConversationTurn } from '../service';
import { fixture } from './conversationEnvelopeFixtures';
import {
  answer,
  singlePersonalPossibilityEvidence,
} from './structuredPossibilityReportFixture';
import { optionalPossibilityLiteratureRequest } from '../literatureIntent';
import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import { syntheticBibliography } from './syntheticLiteraturePublication';

export const literatureModes = [
  'unavailable',
  'bibliography-only',
  'stale-local-bibliography',
  'withdrawn-bibliography',
  'unknown-error',
  'withdrawn',
  'stale-local',
  'explicit-literature',
  'explicit-destination',
  'explicit-pubmed',
  'denied',
  'provider-refused',
  'external-citation',
] as const;
/** Script the selected model and query port; the graph, registry and archive are stock. */
export async function optionalLiteratureReportFixture(
  mode: (typeof literatureModes)[number],
  databasePath?: string,
) {
  const f = await healthContextFixture(undefined, databasePath);
  const base = fixture();
  let authorizationCurrent = true;
  const authorize = jest.fn(async () =>
    mode === 'denied' ? ('denied' as const) : ('authorized' as const),
  );
  const search = jest.fn(async () => {
    if (mode === 'withdrawn' || mode === 'withdrawn-bibliography')
      authorizationCurrent = false;
    if (mode === 'stale-local' || mode === 'stale-local-bibliography')
      await f.repository.delete('health_observation', f.inside.id);
    if (mode === 'unknown-error')
      throw new Error('synthetic unknown external error');
    return mode.endsWith('bibliography') || mode === 'bibliography-only'
      ? { status: 'available' as const, publications: [syntheticBibliography] }
      : { status: 'unavailable' as const };
  });
  const { item, registry } = f;
  const question =
    mode === 'explicit-literature'
      ? '최근 수면 논문을 찾아 설명해 줘.'
      : mode === 'explicit-destination'
        ? 'Europe PMC에서 찾아 줘.'
        : mode === 'explicit-pubmed'
          ? 'PubMed에서 확인해 줘.'
          : conversationIntentRequests.possibilities;
  const data = localData([]).data;
  const external = conversationExternalEvidence({
    selected: requireSelectedAi(
      readySelection(
        {
          providerId: apple.provider.id,
          modelId: apple.modelId,
        },
        [apple],
      ),
    ),
    consent: { authorize: base.authorize },
    externalEvidence: { search },
    queryConsent: {
      authorize,
      isAuthorizationCurrent: () => authorizationCurrent,
    },
    loadLocalData: async () => data,
    researchInputs: createResearchInputTracker(registry, data),
    observer: { inputOrigin: 'shortcut' },
    optionalReportLiterature: optionalPossibilityLiteratureRequest(
      question,
      'possibilities',
    ),
  });
  const literature = external.tools.find(
    tool => tool.id === conversationToolIds.literature,
  );
  if (!literature)
    throw new Error('Stock Conversation did not provide a literature adapter.');
  const artifacts = createConversationArtifactStorage(f.database);
  const session = 'synthetic-literature-session';
  const id = 'synthetic-literature-request';
  const createdAt = '2026-10-05T00:00:00.000Z';
  await artifacts.createSession(session, await artifacts.currentGeneration());
  await artifacts.startRequest({
    id,
    sessionId: session,
    sessionVersion: 0,
    createdAt,
    question,
  });
  const chunk = registry.toSearchChunk(item, 'synthetic local measurement', {
    status: 'unreviewed',
  });
  let count = 0;
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    count++;
    if (count === 1) {
      expect(request.tools?.map(tool => tool.name)).toContain(literature.id);
      expect(JSON.stringify(request.messages)).toContain(item.evidenceId);
      return providerSuccess<LanguageModelResponse>({
        finishReason: 'tool_calls',
        text: '',
        toolCalls: [
          {
            id: 'synthetic-europe-pmc',
            name: literature.id,
            arguments: { topics: ['sleep'] },
          },
        ],
      });
    }
    if (mode === 'provider-refused')
      return providerFailure({
        code: 'safety_refusal',
        message: 'synthetic refusal',
        retryable: false,
      });
    const value =
      mode === 'explicit-pubmed'
        ? {
            answerKind: 'conversation',
            answer: '문헌을 조회했다고 가정한 합성 응답.',
          }
        : { answerKind: 'grounded', answer };
    const citations =
      mode === 'explicit-pubmed'
        ? []
        : [
            mode === 'external-citation'
              ? 'unadmitted-public-record'
              : item.evidenceId,
          ];
    return providerSuccess<LanguageModelResponse>({
      text: JSON.stringify({ type: 'result', value, citations }),
      finishReason: 'complete',
      toolCalls: [],
    });
  });
  const submitted = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >(async (submittedQuestion, previousMessages, signal) => {
    const retention = createConversationRetentionBridge({
      registry,
      signal: signal ?? new AbortController().signal,
      question,
      providerId: apple.provider.id,
      modelId: apple.modelId,
      entryContext: { intent: 'possibilities', entryKey: 'synthetic' },
      observer: {
        onRetentionCandidate: async (candidate, currentSignal) => {
          await artifacts.append(
            {
              ...candidate,
              id,
              createdAt,
              sessionId: session,
              status: candidate.status ?? 'complete',
            },
            currentSignal,
          );
        },
      },
    });
    const result = await runRagConversationTurn(
      {
        ...base.options,
        question: submittedQuestion,
        entryIntent: 'possibilities',
        explicitPossibilityChoice: true,
        previousMessages,
        loadCurrentEvidence: singlePersonalPossibilityEvidence(item, chunk),
        rag: { search: async () => [{ chunk, score: 1 }] as never },
        resolveLocalEvidenceIdentity: reference => registry.resolve(reference),
        onValidatedEvidence: retention.onValidatedEvidence,
        workflow: {
          ...base.options.workflow,
          tools: [literature],
          provider: {
            ...apple.provider,
            capabilities: {
              ...apple.provider.capabilities,
              streaming: false,
              structuredOutput: false,
              toolCalling: true,
            },
            generate,
          },
          execution: {
            ...base.options.workflow.execution,
            providerId: apple.provider.id,
            modelId: apple.modelId,
            allowedScope: {
              sourceKinds: ['personal_record', 'external_medical'],
            },
            budget: {
              ...base.options.workflow.execution.budget,
              executionLimits: 'unbounded',
            },
          },
          revalidateEvidence: bindFeatureEvidenceRevalidation({
            registry,
            external,
          }),
        },
      },
      { signal },
    );
    return (await retention.finish(result)).outcome;
  });
  return {
    f,
    question,
    submitted,
    generate,
    authorize,
    search,
    archives: artifacts,
    id,
    item,
  };
}
