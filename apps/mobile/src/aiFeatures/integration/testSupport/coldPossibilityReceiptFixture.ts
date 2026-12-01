import type { JsonObject } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { captureColdRagConversationState } from '../coldRagConversationState';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import {
  coldRagFactoryFixture,
  emptyLegacyColdCompletion,
} from './coldRagFactoryFixture';
import { window } from './healthContextPersistenceFixture';
import type { HealthContextReader } from '../../../healthEvidence/healthContext/reader';
import type { HealthContextReport } from '../../../healthEvidence/healthContext/types';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { armPossibilityAttempt } from '../../../conversationTools/possibilityOriginalReceipt';
import { canonicalPossibilityFixture } from '../../../ragConversation/testSupport/semanticPossibilityBookmarkFixture';
import { t } from '../../../i18n';

export const coldPossibilityIdentity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};
export const coldPossibilityCreatedAt = '2026-11-14T00:00:00.000Z';

/** Capture an actually paused request before any synthetic provider result can run. */
export async function prepareColdPossibilityReceipt(input: {
  database: SqlDatabase;
  currentReader: () => HealthContextReader;
  report: HealthContextReport;
  mode: string;
}) {
  const { database, currentReader, report, mode } = input;
  const read = currentReader();
  const identity = coldPossibilityIdentity;
  const createdAt = coldPossibilityCreatedAt;
  const eager = {
    version: 1,
    status: 'consent_required',
    charged: true,
  } as const;
  const f = await coldRagFactoryFixture(eager, data => {
    Object.assign(data, {
      readHealthContext: (...args: Parameters<typeof read>) =>
        currentReader()(...args),
    });
  });
  const item = registerHealthContextEvidence({
    registry: f.registry,
    read,
    report,
    scope: {
      kind: 'health_context_period',
      version: 1,
      topic: 'measurements',
      window,
    },
  });
  const { generate } = canonicalPossibilityFixture(item.evidenceId);
  const provider = { ...f.selected.provider, generate, stream: undefined };
  f.dependencies.selectedAi.mockResolvedValue({ ...f.selected, provider });
  const storage = createConversationArtifactStorage(database);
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
  const typed = mode === 'validated typed request';
  const entry: JsonObject = {
    intent: mode === 'unrelated entry' ? 'conversation' : 'possibilities',
    entryKey: 'possibilities',
    ...(typed ? { typedPossibilityReport: true } : {}),
  };
  const context: JsonObject = {
    history: [],
    intent: 'possibilities',
    ...(typed
      ? { authoredCurrentRequest: true, typedPossibilityReport: true }
      : { explicitPossibilityChoice: true }),
  };
  expect(armPossibilityAttempt(context, request)).toBeDefined();
  const options = {
    ...f.options,
    provider,
    request,
    context,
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
      completion: {
        ...emptyLegacyColdCompletion,
        entryContext: entry,
      },
    }),
  );
  const interrupted = await runContinuableConversationWorkflow(
    options,
    {},
    {
      persisted,
      bindPause: next => {
        pause = next;
      },
      waitForContinue: async () => false,
    },
  );
  if (interrupted.status !== 'paused') throw Error(JSON.stringify(interrupted));
  expect(generate).not.toHaveBeenCalled();
  expect(await storage.read(identity.requestId)).toBeNull();
  return { f, provider, generate, entry };
}
