import { render } from '@testing-library/react-native';
import { createAppointmentRepository } from '@orot/storage';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../../appointmentReminders/AppointmentReminderContext';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import type { ConversationSessions } from '../../../ragConversation/conversationSessions';
import { VisitReplySurface } from './overviewVisitReplySurface';
import { useOverviewSavedVisitPreview } from '../useOverviewSavedVisitPreview';
import {
  useOverviewVisitQuestionsArtifact,
  type OverviewVisitQuestionsOwner,
} from '../useOverviewVisitQuestionsArtifact';

/** Mounts the real At a Glance visit card over a caller-owned conversation
 * store, so that a test can mount it again over a restored one. */
export function visitReplyCard(
  f: Awaited<ReturnType<typeof visitHealthFixture>>,
  input: Pick<OverviewVisitQuestionsOwner, 'prepare' | 'services'> & {
    readonly loadSaved: NonNullable<
      Parameters<typeof useOverviewSavedVisitPreview>[0]['loadSaved']
    >;
    readonly withBubble?: boolean;
  },
) {
  const { loadSaved, withBubble, ...actions } = input;
  const owner = { appointment: f.prepared.appointment, active: true };
  const reminders = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  function Card({ store }: { readonly store: ConversationSessions }) {
    const saved = useOverviewSavedVisitPreview({ ...owner, loadSaved });
    return (
      useOverviewVisitQuestionsArtifact(
        { ...owner, ...actions, store, theme, onOpenSource: jest.fn() },
        saved,
      ) ?? null
    );
  }
  return (store: ConversationSessions) =>
    render(
      <AppointmentReminderProvider runtime={reminders}>
        {withBubble ? (
          <VisitReplySurface store={store}>
            <Card store={store} />
          </VisitReplySurface>
        ) : (
          <Card store={store} />
        )}
      </AppointmentReminderProvider>,
    );
}
