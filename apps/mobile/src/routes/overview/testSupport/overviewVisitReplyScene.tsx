import { NativeModules } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createAppointmentRepository } from '@orot/storage';
import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { prepareUpcomingVisitQuestionContext } from '../../../agent/visitQuestions/localContext';
import { captureConversationToolSources } from '../../../aiFeatures/integration/captureConversationToolSources';
import { createConversationVisitTurn } from '../../../aiFeatures/integration/conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { createVisitQuestionSourceService } from '../../../aiFeatures/integration/visitQuestionSourceRegistration';
import { defaultVisitQuestionRouteOperations } from '../../../aiFeatures/integration/visitQuestionsRouteOperations';
import { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../../appointmentReminders/AppointmentReminderContext';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import type { ConversationScreenProps } from '../../../ragConversation/ConversationScreenProps';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { useOverviewSavedVisitPreview } from '../useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from '../useOverviewVisitQuestionsArtifact';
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

/** Presses the real At a Glance button over SQLite records and returns what the
 * person sees. The caller owns fake timers and restores mocks. */
export async function pressCreateVisitQuestions(input: {
  readonly model: VisitModelKind;
  readonly records?: VisitRecordState;
  readonly savedQuestion?: boolean;
  readonly replies: readonly SyntheticVisitReply[];
}) {
  const { model, records = 'complete' } = input;
  const f = await visitHealthFixture('sleep');
  if (input.savedQuestion) await f.save();
  const { healthContextTool, overviewHealthContextTool } = f.prepared;
  jest.mocked(prepareUpcomingVisitQuestionContext).mockResolvedValue({
    ...f.prepared,
    healthContextTool: withRecordState(healthContextTool!, records),
    overviewHealthContextTool: withRecordState(
      overviewHealthContextTool!,
      records,
    ),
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
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
    subscribe: () => () => {},
  });
  function Card() {
    const owner = { appointment, active: true };
    const saved = useOverviewSavedVisitPreview({ ...owner, loadSaved });
    const actions = { store, prepare, services, theme };
    return (
      useOverviewVisitQuestionsArtifact(
        { ...owner, ...actions, onOpenSource: jest.fn() },
        saved,
      ) ?? null
    );
  }
  const reminders = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  const view = await render(
    <AppointmentReminderProvider runtime={reminders}>
      <Card />
    </AppointmentReminderProvider>,
  );
  try {
    const create = 'overview-artifact-visit-questions-create';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() => expect(outcome).toBeDefined(), { timeout: 8000 });
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    return {
      outcome: outcome!,
      denials,
      wires,
      // Read before the card unmounts.
      card: JSON.stringify(screen.toJSON()),
      savedCount: (await f.records.list('visit_question')).length,
    };
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
    NativeModules.OrotProviderDiagnostics = priorDiagnostics;
  }
}
