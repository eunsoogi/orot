import { AppState, NativeModules } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { prepareUpcomingVisitQuestionContext } from '../../../agent/visitQuestions/localContext';
import { captureConversationToolSources } from '../../../aiFeatures/integration/captureConversationToolSources';
import { createConversationVisitTurn } from '../../../aiFeatures/integration/conversationVisitTurn';
import type { AiFeatureLocalData } from '../../../aiFeatures/integration/localData';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { createVisitQuestionSourceService } from '../../../aiFeatures/integration/visitQuestionSourceRegistration';
import { defaultVisitQuestionRouteOperations } from '../../../aiFeatures/integration/visitQuestionsRouteOperations';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { visitReplyCard } from './overviewVisitReplyCard';
import {
  syntheticVisitProvider,
  visitModelId,
  type SyntheticVisitReply,
  type VisitModelKind,
} from './syntheticVisitReplies';

/** complete: every requested sleep record is read. gap: the same record with a
 * stated coverage gap. unreadable: the protected read fails. */
export type VisitRecordState = 'complete' | 'gap' | 'unreadable';

function withRecordState(
  tool: EvidenceSearchTool,
  state: VisitRecordState,
): EvidenceSearchTool {
  return {
    ...tool,
    async search(...args) {
      if (state === 'unreadable') throw new Error('synthetic read failure');
      const batch = await tool.search(...args);
      if (state === 'complete' || 'status' in batch) return batch;
      return {
        ...batch,
        coverage: batch.coverage.map(row => ({
          ...row,
          gaps: [...row.gaps, 'quantity_sensor_series_limit_reached'],
          truncated: true,
        })),
      };
    },
  };
}

type VisitFixture = Awaited<ReturnType<typeof visitHealthFixture>>;

/** Presses the real At a Glance button over SQLite records and returns what the
 * person sees. The caller owns fake timers and restores mocks. */
export async function pressCreateVisitQuestions(input: {
  readonly model: VisitModelKind;
  readonly records?: VisitRecordState;
  readonly savedQuestion?: boolean;
  readonly replies: readonly SyntheticVisitReply[];
  /** After the question was saved and before the button is pressed. */
  readonly beforeCreate?: (f: VisitFixture) => Promise<unknown>;
  /** After the answer is kept and before the card settles it. */
  readonly afterAnswer?: (f: VisitFixture) => Promise<unknown>;
  /** While the settled card is mounted. `leave` ends the card and its store. */
  readonly afterCreate?: (scene: {
    readonly f: VisitFixture;
    readonly storage: ReturnType<typeof createConversationArtifactStorage>;
    readonly store: ReturnType<typeof createConversationSessions>;
    readonly loadLocalData: () => Promise<AiFeatureLocalData>;
    readonly mount: ReturnType<typeof visitReplyCard>;
    /** Sends one native phase or protected-data event to every subscriber. */
    readonly emit: (event: ConversationExecutionEvent) => void;
    /** Every request that a model received so far. */
    readonly wires: readonly unknown[];
    leave(): Promise<void>;
  }) => Promise<void>;
}) {
  const { model, records = 'complete' } = input;
  const f = await visitHealthFixture('sleep');
  if (input.savedQuestion) await f.save();
  await input.beforeCreate?.(f);
  const { healthContextTool, overviewHealthContextTool } = f.prepared;
  jest.mocked(prepareUpcomingVisitQuestionContext).mockResolvedValue({
    ...f.prepared,
    healthContextTool: withRecordState(healthContextTool!, records),
    overviewHealthContextTool: withRecordState(
      overviewHealthContextTool!,
      records,
    ),
    saveReviewedQuestions: (questions: Parameters<typeof f.save>[0]) =>
      f.save({ questions } as never),
  } as never);
  const appointment = f.prepared.appointment;
  jest
    .spyOn(defaultVisitQuestionRouteOperations, 'loadAppointment')
    .mockImplementation(
      async () => (await f.records.get('appointment', appointment.id)) ?? null,
    );
  const denials: string[] = [];
  const priorDiagnostics = NativeModules.OrotProviderDiagnostics;
  NativeModules.OrotProviderDiagnostics = {
    enabled: true,
    report: (_feature: string, _stage: string, outcome: string) => {
      if (outcome.startsWith('visit_native_tool_')) denials.push(outcome);
    },
  };
  const queue = [...input.replies];
  const wires: unknown[] = [];
  const provider = syntheticVisitProvider(model, (offersTools, wire) => {
    wires.push(wire);
    if (wires.length > 20) throw new Error('unbounded model calls');
    // The on-device run may already hold the record, so it offers no read.
    while (queue.length > 1 && queue[0]!.calls && !offersTools) queue.shift();
    return queue.length > 1 ? queue.shift()! : queue[0]!;
  });
  const remote = model !== 'on-device';
  const contextWindowTokens = remote ? 200_000 : 8192;
  const option = {
    provider,
    modelId: visitModelId,
    displayName: 'Synthetic',
    privacyBoundary: remote ? 'selected-context-remote' : 'on-device',
    availability: { status: 'available' },
    contextWindowTokens,
    ...(remote ? {} : { nativeContextAdmission: true }),
  } as never;
  const registry = new LocalEvidenceReferenceRegistry();
  const repository = createLocalHealthEvidenceRepository(f.database);
  const loadSaved = (appointmentId: string) =>
    loadSavedVisitQuestionState({
      appointmentId,
      records: f.records,
      sourceReader: repository,
      readHealthContext: f.read,
      registry,
    });
  const loadLocalData = async () => ({
    ...localData([]).data,
    repository,
    readHealthContext: f.read,
  });
  const { registerVisitQuestionSource } = createVisitQuestionSourceService(
    registry,
    loadLocalData,
  );
  const run = createConversationVisitTurn({
    loadLocalData,
    registry,
    loadSaved,
    registerSource: registerVisitQuestionSource,
  });
  let outcome: RagConversationOutcome | undefined;
  const prepare: NonNullable<
    ConversationScreenProps['prepareVisitQuestions']
  > = async (question, _history, signal, observer, context) => {
    outcome = await run({
      question,
      signal: signal!,
      observer,
      context,
      resolveSelectedAi: async () =>
        ({
          status: 'ready',
          provider,
          option,
          modelId: visitModelId,
          selection: { providerId: provider.id, modelId: visitModelId },
          recipient: remote ? 'Synthetic remote' : 'on-device',
          remoteProcessing: remote,
        }) as never,
      confirmConsent: async () => true,
    });
    await input.afterAnswer?.(f);
    return outcome;
  };
  const storage = createConversationArtifactStorage(f.database);
  let ids = 0;
  const store = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `visit-reply-${++ids}`,
      now: () => now,
      captureToolSources: async (event, sessionId) =>
        captureConversationToolSources(event, registry, storage, sessionId),
    }),
  });
  const services = {
    resolveSource: registry.resolve.bind(registry),
    registerVisitQuestionSource,
  };
  let unlocked = true;
  const observers = new Set<(event: ConversationExecutionEvent) => void>();
  const emit = (event: ConversationExecutionEvent) => {
    if (event.kind === 'protectedData') unlocked = event.available;
    for (const observer of [...observers]) observer(event);
  };
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => unlocked,
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
    subscribe: observer => {
      observers.add(observer);
      return () => observers.delete(observer);
    },
  });
  const mount = visitReplyCard(f, { prepare, services, loadSaved });
  const view = await mount(store);
  let mounted = true;
  const leave = async () => {
    if (!mounted) return;
    mounted = false;
    await view.unmount();
    store.dispose();
  };
  try {
    const create = 'overview-artifact-visit-questions-create';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() => expect(outcome).toBeDefined(), { timeout: 8000 });
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    // Read before the card unmounts.
    const card = JSON.stringify(screen.toJSON());
    const scene = {
      f,
      storage,
      store,
      loadLocalData,
      mount,
      emit,
      wires,
      leave,
    };
    await input.afterCreate?.(scene);
    return {
      outcome: outcome!,
      denials,
      wires,
      card,
      savedCount: (await f.records.list('visit_question')).length,
    };
  } finally {
    await leave();
    f.close();
    NativeModules.OrotProviderDiagnostics = priorDiagnostics;
  }
}
