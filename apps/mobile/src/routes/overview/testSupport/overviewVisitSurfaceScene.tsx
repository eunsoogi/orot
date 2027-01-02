import { useSyncExternalStore } from 'react';
import { View as MockView } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createAppointmentRepository } from '@orot/storage';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../../appointmentReminders/AppointmentReminderContext';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createConversationSessionRetention } from '../../../ragConversation/conversationSessionRetention';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { OverviewConversationSurface } from '../OverviewConversationSurface';
import { useOverviewSavedVisitPreview } from '../useOverviewSavedVisitPreview';
import { useOverviewVisitQuestionsArtifact } from '../useOverviewVisitQuestionsArtifact';
import {
  createFaultAdapter,
  createFaultWrappedProvider,
} from './overviewVisitTakeoverSceneParts';
import { setupVisitConsentForScene } from './overviewVisitTakeoverSetup';
import { buildVisitTakeoverTurn } from './overviewVisitTakeoverTurn';
import {
  draftText,
  texts,
  visitCreateId,
  type VisitSceneFault,
} from './overviewVisitTakeoverTypes';
import { questions, read } from './visitReplyScripts';

const realImmediate = setImmediate;
const cardId = 'overview-artifact-visit-questions';

/** Mounts the real Overview surface and Visit Questions card together over SQLite. */
export async function openOverviewVisitSurfaceScene(
  initialFault: VisitSceneFault = {},
) {
  installFingerprint();
  const fixture = await visitHealthFixture('sleep');
  const fault: VisitSceneFault = { ...initialFault };
  const { adapter } = createFaultAdapter(fault, () => {});
  jest.mocked(conversationExecutionNative).mockReturnValue(adapter as never);
  let reads = 0;
  let queue = [read, questions()];
  const provider = createFaultWrappedProvider({
    model: 'on-device',
    fault,
    getQueue: () => queue,
    onCall: () => 0,
    onTotalCall: () => 0,
  });
  const { consentPort, selectedAi } = await setupVisitConsentForScene({
    database: fixture.database,
    model: 'on-device',
    provider,
    fault,
  });
  const { registry, loadSaved, registerVisitQuestionSource, prepare } =
    buildVisitTakeoverTurn({
      fixture,
      fault,
      consentPort,
      selectedAi,
      getReads: () => reads,
      incrementReads: () => {
        reads += 1;
      },
      setOutcome: () => {},
    });
  const storage = createConversationArtifactStorage(fixture.database);
  let ids = 0;
  const store = createConversationSessions({
    execution: adapter as never,
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `surface-scope-${++ids}`,
      now: () => now,
    }),
  });
  const reminders = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(fixture.records, fixture.database),
  );
  const services = {
    resolveSource: registry.resolve.bind(registry),
    registerVisitQuestionSource,
  };
  let props = { appointment: fixture.prepared.appointment, mounted: true };
  const listeners = new Set<() => void>();
  function Card({
    appointment,
  }: {
    appointment: typeof fixture.prepared.appointment;
  }) {
    const preview = useOverviewSavedVisitPreview({
      active: true,
      appointment,
      loadSaved,
    });
    return (
      useOverviewVisitQuestionsArtifact(
        {
          active: true,
          appointment,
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
  function Shell() {
    const p = useSyncExternalStore(
      cb => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      () => props,
    );
    const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const session = snap.sessions.find(row => row.id === snap.activeId)!;
    if (!p.mounted) return null;
    return (
      <AppointmentReminderProvider runtime={reminders}>
        <OverviewConversationSurface
          session={session}
          composer={<MockView testID="composer" />}
          mayShowReply
          onDismissFinal={id => store.dismissOverviewPlainFinal(session.id, id)}
          onDismissError={() => store.dismissError(session.id)}
        >
          <Card appointment={p.appointment} />
        </OverviewConversationSurface>
      </AppointmentReminderProvider>
    );
  }
  const view = await render(<Shell />);
  const flush = async (rounds = 20) => {
    for (let i = 0; i < rounds; i++) {
      await act(async () => {
        jest.advanceTimersByTime(5);
        await new Promise<void>(done => realImmediate(() => done()));
      });
    }
  };
  const setProps = async (patch: Partial<typeof props>) => {
    props = { ...props, ...patch };
    await act(async () => listeners.forEach(cb => cb()));
    await flush(15);
  };
  const inspect = () => {
    const card = screen.queryByTestId(cardId);
    const err = screen.queryByTestId('rag-conversation-error');
    const plain = screen.queryByTestId('overview-assistant-reply');
    return {
      cardAlerts: card
        ? within(card)
            .queryAllByRole('alert')
            .map(el => texts(el).join(' '))
        : [],
      bubbleError: Boolean(err),
      bubbleText: String(err?.props.children ?? plain?.props.children ?? ''),
      hasDraft: texts(screen.toJSON()).some(line => line.includes(draftText)),
    };
  };
  await waitFor(() => expect(screen.getByTestId(visitCreateId)).toBeEnabled());
  const press = async () => {
    reads = 0;
    queue = [read, questions()];
    await fireEvent.press(screen.getByTestId(visitCreateId));
    let calm = 0;
    for (let i = 0; i < 4000 && calm < 10; i++) {
      await flush(1);
      const s = store
        .getSnapshot()
        .sessions.find(r => r.id === store.getSnapshot().activeId)!;
      const btn = screen.queryByTestId(visitCreateId);
      calm =
        (reads > 0 || i > 25) &&
        !s.busy &&
        !btn?.props.accessibilityState?.busy &&
        !btn?.props.accessibilityState?.disabled
          ? calm + 1
          : 0;
    }
    return inspect();
  };
  return {
    f: fixture,
    fault,
    store,
    setProps,
    flush,
    inspect,
    press,
    close: async () => {
      await view.unmount();
      store.dispose();
      fixture.close();
    },
  };
}
