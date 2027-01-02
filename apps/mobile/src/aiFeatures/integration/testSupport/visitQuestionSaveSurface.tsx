import { useSyncExternalStore, type ComponentProps } from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createAppointmentRepository } from '@orot/storage';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../../appointmentReminders/AppointmentReminderContext';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import { visitReplyCard } from '../../../routes/overview/testSupport/overviewVisitReplyCard';
import { ConversationVisitQuestionCard } from '../ConversationVisitQuestionCard';
import { NextVisitQuestionsRoute } from '../NextVisitQuestionsRoute';
import type { createConversationVisitTurn } from '../conversationVisitTurn';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

/** Every surface that generates a visit question and offers to save it. */
export const visitSaveSurfaces = [
  'At a Glance',
  'Conversation',
  'question screen',
] as const;

type RunTurn = ReturnType<typeof createConversationVisitTurn>;
type CardServices = ComponentProps<
  typeof ConversationVisitQuestionCard
>['services'];

export async function pressWhenEnabled(testID: string) {
  const enabled = () => expect(screen.getByTestId(testID)).toBeEnabled();
  await waitFor(enabled, { timeout: 8000 });
  await fireEvent.press(screen.getByTestId(testID));
}

/** Generates questions on the surface and selects them where the surface asks
 * for that. Returns the button that saves them. */
export async function showGeneratedVisitQuestion(
  surface: (typeof visitSaveSurfaces)[number],
  input: {
    readonly f: Awaited<ReturnType<typeof visitHealthFixture>>;
    readonly store: ConversationSessions;
    readonly services: CardServices;
    readonly access: Pick<
      Parameters<RunTurn>[0],
      'resolveSelectedAi' | 'confirmConsent'
    >;
    readonly loadSaved: Parameters<typeof visitReplyCard>[1]['loadSaved'];
    readonly runTurn: RunTurn;
    readonly select: readonly number[];
    readonly failed?: () => boolean;
  },
) {
  const { f, store, services, access } = input;
  if (surface === 'question screen') {
    const reminders = createAppointmentReminderRuntime(async () =>
      createAppointmentRepository(f.records, f.database),
    );
    const props = { ...services, ...access, selectedAiRevision: 0 };
    const view = await render(
      <AppointmentReminderProvider runtime={reminders}>
        <NextVisitQuestionsRoute
          {...(props as unknown as ComponentProps<
            typeof NextVisitQuestionsRoute
          >)}
          onBack={jest.fn()}
          onOpenProviderSelection={jest.fn()}
          onOpenSource={jest.fn()}
          onRouteStateChange={jest.fn()}
        />
      </AppointmentReminderProvider>,
    );
    await pressWhenEnabled('next-visit-generate');
    const redraw = () =>
      Promise.reject(new Error('The question screen is not drawn anew here.'));
    return {
      ...{ saveButton: 'next-visit-review-save', unmount: view.unmount },
      redraw,
    };
  }
  const drawOverview = visitReplyCard(f, {
    services,
    loadSaved: input.loadSaved,
    prepare: (question, _history, signal, observer, context) => {
      // A typed request offers the same reads to every model.
      const typed = { ...context!, directOverviewVisitRequest: undefined };
      return input.runTurn({
        ...{ question, signal: signal!, observer, context: typed, ...access },
      });
    },
  });
  const draw = {
    'At a Glance': () => drawOverview(store),
    Conversation: () => render(<ConversationCard {...{ store, services }} />),
  };
  let view = await draw['At a Glance']();
  await pressWhenEnabled('overview-artifact-visit-questions-create');
  if (input.failed) {
    await waitFor(() => {
      expect(input.failed!()).toBe(true);
      expect(
        store
          .getSnapshot()
          .sessions.every(session => !session.busy && !session.preparingSend),
      ).toBe(true);
    });
    expect(screen.queryByTestId('inline-visit-select-0')).toBeNull();
    return {
      saveButton: 'inline-visit-save',
      unmount: () => view.unmount(),
      redraw: () => Promise.resolve(),
    };
  }
  await screen.findByTestId(`inline-visit-select-${input.select[0]}`);
  if (surface === 'Conversation') {
    await view.unmount();
    view = await draw.Conversation();
  }
  for (const index of input.select)
    await pressWhenEnabled(`inline-visit-select-${index}`);
  return {
    saveButton: 'inline-visit-save',
    unmount: () => view.unmount(),
    /** Mounts the card again over the same conversation, as a return to its
     * tab does. Nothing that only the mounted card held is left. */
    async redraw() {
      await view.unmount();
      view = await draw[surface]();
      await screen.findByTestId('inline-visit-save');
    },
  };
}

/** The card of the same kept answer, as Conversation shows it. */
function ConversationCard({
  store,
  services,
}: {
  readonly store: ConversationSessions;
  readonly services: CardServices;
}) {
  const live = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const session = live.sessions.find(item => item.id === live.activeId)!;
  return (
    <ConversationVisitQuestionCard
      message={session.messages.at(-1)!}
      onOpenSource={jest.fn()}
      onRegenerate={jest.fn()}
      operations={defaultVisitQuestionRouteOperations}
      services={services}
      sessionId={session.id}
      store={store}
      theme={theme}
    />
  );
}
