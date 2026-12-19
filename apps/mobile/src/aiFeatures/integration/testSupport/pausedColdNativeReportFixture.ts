import {
  type healthContextFixture,
  window,
} from './healthContextPersistenceFixture';
import {
  coldRagFactoryFixture,
  emptyLegacyColdCompletion,
} from './coldRagFactoryFixture';
import {
  registerHealthContextEvidence,
  ownsCanonicalHealthPromptEvidence,
} from '../healthContextEvidence';
import { captureColdRagConversationState } from '../coldRagConversationState';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { bindPossibilityClinicalRelevance } from '../../../ragConversation/possibilityClinicalRelevance';
import { guidedLookupTools } from '../../../ragConversation/guidedLookupTask';
import {
  freshRoutedPossibilityVersion,
  withRoutedPossibilityAnalysisTask,
} from '../../../ragConversation/compactRoutedPossibilityPrompt';
import { withCanonicalHealthPromptWitness } from '../../../providers/canonicalHealthPromptWitness';
import { loadPrivateCloudComputeOption } from '../../../providers/selection/privateCloudCompute';
import { reportNativeContext } from '../../../providers/reportNativeContext';
import { applePrivateCloudComputeNativeBridge } from '../../../providers/apple/nativeBridge';
import { canonicalPossibilityFixture } from '../../../ragConversation/testSupport/semanticPossibilityBookmarkFixture';
import { armPossibilityAttempt } from '../../../conversationTools/possibilityOriginalReceipt';
import { routedPossibilityBudget } from '../routedPossibilityBudget';
import { bindNativeReportContext } from '@orot/agent-runtime';
import { t } from '../../../i18n';
import type { LanguageModelRequest } from '@orot/model-runtime';

export const identity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};
export const createdAt = '2026-11-14T00:00:00.000Z';

export async function pauseColdNativeReport(
  seed: Awaited<ReturnType<typeof healthContextFixture>>,
  currentRead: () => Awaited<ReturnType<typeof healthContextFixture>>['read'],
  legacy: boolean,
) {
  const pcc = applePrivateCloudComputeNativeBridge;
  jest.spyOn(pcc, 'getAvailability').mockResolvedValue({ status: 'available' });
  const option = await loadPrivateCloudComputeOption();
  const { provider, modelId } = option;
  const selection = { providerId: provider.id, modelId };
  const chosen = {
    status: 'ready' as const,
    provider,
    option,
    modelId,
    selection,
    recipient: 'pcc-synthetic-account',
    remoteProcessing: true,
  };
  const eager = {
    version: 1,
    status: 'consent_required',
    charged: true,
  } as const;
  const f = await coldRagFactoryFixture(
    eager,
    data => {
      Object.assign(data, {
        readHealthContext: (...args: Parameters<typeof seed.read>) =>
          currentRead()(...args),
      });
    },
    undefined,
    chosen,
  );
  const item = registerHealthContextEvidence({
    registry: f.registry,
    read: seed.read,
    report: seed.report,
    scope: {
      kind: 'health_context_period',
      version: 1,
      topic: 'measurements',
      window,
    },
  });
  const canned = canonicalPossibilityFixture(item.evidenceId).generate;
  const nativeCalls: LanguageModelRequest[] = [];
  const send = async (request: LanguageModelRequest) => {
    nativeCalls.push(request);
    const result = await canned(request);
    if (!result.ok) throw Error('synthetic accepted terminal expected');
    return result.value;
  };
  jest.spyOn(pcc, 'generate').mockImplementation(send);
  jest.spyOn(pcc, 'stream').mockImplementation(async function* (request) {
    yield { type: 'completed', response: await send(request) };
  });
  const storage = createConversationArtifactStorage(seed.database);
  await storage.createSession(
    identity.sessionId,
    await storage.currentGeneration(),
  );
  const request = t('conversationActions.possibilities');
  await storage.startRequest({
    ...identity,
    id: identity.requestId,
    question: request,
    createdAt,
  });
  const entry = { intent: 'possibilities', entryKey: 'possibilities' };
  const context = {
    history: [],
    intent: 'possibilities',
    explicitPossibilityChoice: true,
  };
  armPossibilityAttempt(context, request);
  const budgeted = routedPossibilityBudget(f.options, context, option);
  const task = withRoutedPossibilityAnalysisTask(
    bindPossibilityClinicalRelevance(budgeted.task, ref =>
      f.registry.resolve(ref),
    ),
    { context },
    budgeted.execution.budget,
    freshRoutedPossibilityVersion('80'),
    undefined,
    undefined,
    undefined,
    ref => f.registry.resolve(ref),
  );
  const options = {
    ...budgeted,
    request,
    context,
    task: withCanonicalHealthPromptWitness(task, obs =>
      ownsCanonicalHealthPromptEvidence(f.registry, obs),
    ),
    tools: guidedLookupTools(task, budgeted.tools, true),
    initialEvidence: {
      items: [item],
      coverage: [
        {
          sourceKind: 'personal_record' as const,
          searchedSourceIds: [item.sourceId],
          returnedCount: 1,
          resultLimit: 1,
          gaps: [],
          truncated: false,
        },
      ],
      conflicts: [],
    },
  };
  if (!legacy)
    bindNativeReportContext(options.execution, reportNativeContext(option)!);
  let pause = () => {};
  f.authorize.mockImplementation(async () => {
    pause();
    return 'authorized';
  });
  const persisted = await storage.openWorkflowContinuation(
    identity,
    async boundary => ({
      ...(await captureColdRagConversationState({
        registry: f.registry,
        tracker: f.tracker,
        external: f.external,
        sessionId: identity.sessionId,
        operationRunId: 'run',
        options,
        signal: f.controller.signal,
        batches: boundary.evidenceBatches!,
        knownCallIds: boundary.knownCallIds,
      })),
      publicSearch: eager,
      completion: { ...emptyLegacyColdCompletion, entryContext: entry },
    }),
  );
  const interrupted = await runContinuableConversationWorkflow(
    options,
    {},
    {
      persisted,
      bindPause: cb => {
        pause = cb;
      },
      waitForContinue: async () => false,
    },
  );
  if (interrupted.status !== 'paused')
    throw Error(
      JSON.stringify({
        interrupted,
        authorize: f.authorize.mock.calls.length,
        provider: nativeCalls.length,
      }),
    );
  expect(nativeCalls).toHaveLength(0);
  return { f, nativeCalls, chosen, provider, option, storage };
}
