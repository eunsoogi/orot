import { webReference } from '../../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { storeOverviewPossibilityOriginal } from '../../../conversationTools/overviewPossibilityOriginal';
import {
  decodeConversationArtifact,
  type ConversationArtifact,
} from '../../../storage/conversationArtifactCodec';
import type { EvidenceReference } from '@orot/agent-runtime';
import { AppState } from 'react-native';
import { createConversationRetentionBridge } from '../../../aiFeatures/integration/conversationRetentionBridge';
import type { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  initializePossibilityBookmarkStorage,
  legacyPossibilityBookmarkObserver,
} from '../../../ragConversation/testSupport/legacyPossibilityBookmarkObserver';
import { canonicalPossibilityFixture } from '../../../ragConversation/testSupport/semanticPossibilityBookmarkFixture';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { OverviewPossibilityArtifact } from '../OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from '../useOverviewPossibilityArtifact';

type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;
type NativeEvent = Parameters<Parameters<Native['subscribe']>[0]>[0];
type Fixture = Awaited<ReturnType<typeof healthContextFixture>>;
type Send = ConversationScreenProps['onSend'];
export const now = '2026-10-05T00:00:00.000Z';

export function installProtection(admitExecution = false) {
  const listeners = new Set<(event: NativeEvent) => void>();
  const probe = jest.fn(async () => true);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ||
      AppState.currentState === 'inactive' ||
      AppState.currentState === 'background'
        ? AppState.currentState
        : 'unknown',
    begin: async () => admitExecution,
    end: () => {},
    isActive: async () => admitExecution,
    protectedDataAvailable: probe,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  return {
    probe,
    phase() {
      for (const listener of [...listeners]) listener({ kind: 'phase' });
    },
    protect(available: boolean) {
      for (const listener of [...listeners])
        listener({ kind: 'protectedData', available });
    },
  };
}

export function stockSender(
  f: Pick<Fixture, 'item' | 'registry'>,
  legacy = false,
  inherited: readonly EvidenceReference[] = [],
) {
  const canonical = canonicalPossibilityFixture(f.item.evidenceId);
  const chunk = f.registry.toSearchChunk(f.item, 'synthetic local evidence', {
    status: 'unreviewed',
  });
  const send = jest.fn<ReturnType<Send>, Parameters<Send>>(
    async (question, _previous, signal, observer, entry) => {
      if (
        !signal ||
        !observer?.onRetentionCandidate ||
        entry?.intent !== 'possibilities'
      )
        throw new Error('Missing canonical quick-choice or retention owner');
      const bridge = createConversationRetentionBridge({
        observer: legacy
          ? legacyPossibilityBookmarkObserver(observer)
          : observer,
        registry: f.registry,
        signal,
        question,
        entryContext: entry,
        providerId: 'sample',
        modelId: 'sample',
      });
      const finished = await runRagConversationTurn(
        {
          ...canonical.options,
          question,
          entryIntent: 'possibilities',
          authoredCurrentRequest: true,
          explicitPossibilityChoice: true,
          loadCurrentEvidence: async () => ({
            batch: {
              items: [f.item],
              coverage: [
                {
                  sourceKind: 'personal_record',
                  searchedSourceIds: [f.item.sourceId],
                  returnedCount: 1,
                  resultLimit: 1,
                  gaps: [],
                  truncated: false,
                },
              ],
              conflicts: [],
            },
            chunks: [chunk],
          }),
          rag: { search: jest.fn(async () => [{ chunk, score: 1 }] as never) },
          resolveLocalEvidenceIdentity: reference =>
            f.registry.resolve(reference),
          onValidatedEvidence: references =>
            bridge.onValidatedEvidence([...references, ...inherited]),
          workflow: {
            ...canonical.options.workflow,
            revalidateEvidence: (references, abortSignal) =>
              f.registry.revalidateEvidence(references, abortSignal),
            execution: {
              ...canonical.options.workflow.execution,
              providerId: 'sample',
              modelId: 'sample',
              allowedScope: { sourceKinds: ['personal_record'] },
            },
          },
        },
        { signal },
      );
      return (await bridge.finish(finished)).outcome;
    },
  );
  return { send, generate: canonical.generate };
}

export async function openFixture(f: Fixture) {
  // The in-memory evidence fixture has no callback queue. Stock op-sqlite
  // serializes transactions per handle, but not independent execute calls.
  let tail = Promise.resolve();
  const database = guardedNativeDatabase({
    ...f.database,
    transaction(operation) {
      const result = tail.then(() => f.database.transaction(operation));
      tail = result.catch(() => {});
      return result;
    },
  });
  const storage = await initializePossibilityBookmarkStorage(database);
  let nextId = 0;
  // Tests may select another model's conversation for later stores, and
  // the time later turns are saved at.
  const continuous = {
    id: 'selected',
    modelId: 'sample',
    updatedAt: now,
    savedAt: now,
  };
  const sessionOptions = (useProtectedPromptHistory = false) => ({
    useProtectedPromptHistory,
    continuousSession: async () => ({
      id: continuous.id,
      version: 0,
      updatedAt: continuous.updatedAt,
      model: { providerId: 'sample', modelId: continuous.modelId },
    }),
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `synthetic-overview-${++nextId}`,
      now: () => continuous.savedAt,
    }),
    restoreSession: async () => [],
    restoreSessionPage: async () => ({
      turns: [],
      taskCards: [],
      nextCursor: null,
    }),
  });
  const newStore = (useProtectedPromptHistory = false) =>
    createConversationSessions(sessionOptions(useProtectedPromptHistory));
  const props = {
    active: true,
    isCurrent: () => true,
    openDatabase: jest.fn(async () => database),
    isCurrentDatabase: (candidate: typeof database) => candidate === database,
  };
  const onOpenCitation = jest.fn();
  function Screen({
    store,
    send,
    ownership,
  }: {
    store: ReturnType<typeof newStore>;
    send: Send;
    ownership?: import('../../../navigation/navigationRouteContracts').NavigationRouteOwnership;
  }) {
    return (
      <OverviewPossibilityArtifact
        artifact={useOverviewPossibilityArtifact({
          ...props,
          store,
          send,
          ownership,
        })}
        onOpenCitation={onOpenCitation}
      />
    );
  }
  return {
    newStore,
    continuous,
    sessionOptions,
    Screen,
    onOpenCitation,
    storage,
    database,
    openDatabase: props.openDatabase,
  };
}

/** Display proof accepts public web citations, while still rejecting generated AI artifacts. */
export function expectOverviewRejectsNonpersonalCitation(
  value: ConversationArtifact,
) {
  const decode = (citations: ConversationArtifact['citations']) =>
    decodeConversationArtifact(
      JSON.stringify({
        ...value,
        citations,
        possibilityOverviewOriginal: storeOverviewPossibilityOriginal(
          value.possibilityOverviewOriginal!.report,
          value.sources,
          citations,
        ),
      }),
    );
  expect(decode([webReference])).not.toBeNull();
  const generated = {
    ...webReference,
    sourceKind: 'generated_artifact' as const,
    locator: { type: 'conversation_turn', id: 'generated-1' },
  };
  expect(decode([generated])).toBeNull();
}
