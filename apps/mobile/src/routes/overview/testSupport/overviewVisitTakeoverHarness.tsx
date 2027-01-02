import { render, screen, waitFor } from '@testing-library/react-native';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { captureConversationToolSources } from '../../../aiFeatures/integration/captureConversationToolSources';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../../appointmentReminders/AppointmentReminderContext';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { useOverviewSavedVisitPreview } from '../useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from '../useOverviewVisitQuestionsArtifact';
import {
  type SyntheticVisitReply,
  type VisitModelKind,
} from './syntheticVisitReplies';
import { questions, read } from './visitReplyScripts';
import {
  createFaultAdapter,
  createFaultStorageProxy,
  createFaultWrappedProvider,
} from './overviewVisitTakeoverSceneParts';
import {
  setupVisitConsentForScene,
  waitAndReadVisitPress,
} from './overviewVisitTakeoverSetup';
import { buildVisitTakeoverTurn } from './overviewVisitTakeoverTurn';
import {
  savedText,
  texts,
  visitCreateId,
  type VisitSceneContext,
  type VisitSceneFault,
} from './overviewVisitTakeoverTypes';

export {
  draftText,
  genericErrorText,
  savedText,
  texts,
  unstoredDraftNotice,
  visitCreateId,
  type VisitFixture,
  type VisitSceneContext,
  type VisitSceneFault,
} from './overviewVisitTakeoverTypes';

/** Mounts the real At a Glance Visit card over SQLite with injectable outer faults. */
export async function openOverviewVisitScene(input: {
  model: VisitModelKind;
  saved?: boolean;
  initialFault?: VisitSceneFault;
  setup?: (
    ctx: VisitSceneContext,
  ) => VisitSceneFault | void | Promise<VisitSceneFault | void>;
}) {
  installFingerprint();
  const f = await visitHealthFixture('sleep');
  if (input.saved) await f.save();
  const appointment = f.prepared.appointment;
  const fault: VisitSceneFault = { ...input.initialFault };
  let lease = '';
  const { adapter, emit } = createFaultAdapter(fault, id => {
    lease = id;
  });
  jest.mocked(conversationExecutionNative).mockReturnValue(adapter as never);
  let reads = 0;
  let queue: SyntheticVisitReply[] = [
    ...(fault.replies ?? [read, questions()]),
  ];
  let calls = 0;
  let totalCalls = 0;
  const provider = createFaultWrappedProvider({
    model: input.model,
    fault,
    getQueue: () => queue,
    onCall: () => ++calls,
    onTotalCall: () => ++totalCalls,
  });
  const { consentPort, selectedAi } = await setupVisitConsentForScene({
    database: f.database,
    model: input.model,
    provider,
    fault,
  });
  let outcome: RagConversationOutcome | undefined;
  const { registry, loadSaved, registerVisitQuestionSource, prepare } =
    buildVisitTakeoverTurn({
      fixture: f,
      fault,
      consentPort,
      selectedAi,
      getReads: () => reads,
      incrementReads: () => {
        reads += 1;
      },
      setOutcome: value => {
        outcome = value;
      },
    });
  let storageFaultHit = false;
  const realStorage = createConversationArtifactStorage(f.database);
  const storage = createFaultStorageProxy(realStorage, fault, () => {
    storageFaultHit = true;
  });
  let ids = 0;
  const store = createConversationSessions({
    execution: adapter as never,
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `visit-takeover-${++ids}`,
      now: () => now,
      captureToolSources: async (event, sessionId) => {
        if (fault.capture) {
          storageFaultHit = true;
          fault.capture();
        }
        return captureConversationToolSources(
          event,
          registry,
          storage,
          sessionId,
        );
      },
    }),
  });
  const reminders = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  const services = {
    resolveSource: registry.resolve.bind(registry),
    registerVisitQuestionSource,
  };
  let props: { appointment: typeof appointment | null; active: boolean } = {
    appointment,
    active: true,
  };
  function Card(p: typeof props) {
    const preview = useOverviewSavedVisitPreview({ ...p, loadSaved });
    return (
      useOverviewVisitQuestionsArtifact(
        {
          ...p,
          prepare: prepare as never,
          services,
          store,
          theme,
          onOpenSource: jest.fn(),
        },
        preview,
      ) ?? null
    );
  }
  const tree = () => (
    <AppointmentReminderProvider runtime={reminders}>
      <Card {...props} />
    </AppointmentReminderProvider>
  );
  const view = await render(tree());
  const setCard = async (patch: Record<string, unknown>) => {
    props = { ...props, ...patch };
    await view.rerender(tree());
  };
  await waitFor(() => expect(screen.getByTestId(visitCreateId)).toBeEnabled());
  if (input.saved)
    await waitFor(() =>
      expect(
        texts(screen.toJSON()).some(line => line.includes(savedText)),
      ).toBe(true),
    );
  const ctx: VisitSceneContext = {
    f,
    fault,
    emit,
    store,
    lease: () => lease,
    setCard,
    storage: realStorage,
    loadSaved,
  };
  const press = async (nextReplies?: readonly SyntheticVisitReply[]) => {
    outcome = undefined;
    reads = 0;
    calls = 0;
    storageFaultHit = false;
    queue = [...(nextReplies ?? fault.replies ?? [read, questions()])];
    const readback = await waitAndReadVisitPress({
      store,
      getReads: () => reads,
    });
    return {
      ...readback,
      outcome: outcome as RagConversationOutcome | undefined,
      calls,
      totalCalls,
      storageFaultHit,
      savedCount: (await f.records.list('visit_question')).length,
    };
  };
  const resetFault = () => {
    for (const key of Object.keys(fault))
      delete fault[key as keyof VisitSceneFault];
    emit({ kind: 'protectedData', available: true });
  };
  const close = async () => {
    await view.unmount();
    store.dispose();
    f.close();
  };
  if (input.setup) Object.assign(fault, await input.setup(ctx));
  return { ...ctx, press, resetFault, close };
}
