import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { createAppointmentRepository } from '@orot/storage';
import { installSavedVisitReturnFixture } from './testSupport/savedVisitReturnFixture';
import {
  AppointmentReminderProvider,
  createAppointmentReminderRuntime,
} from '../../appointmentReminders/AppointmentReminderContext';
import {
  OverviewOwnedArtifacts,
  OverviewVisitArtifactBoundary,
} from './OverviewOwnedArtifacts';
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { HealthContextChangedError } from '../../healthEvidence/healthContext/healthContextChangedError';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { t } from '../../i18n';

jest.mock('../../ragConversation/conversationExecutionNative');

// Synthetic data on real SQLite. The first read meets health commits on every
// bounded attempt (as an automatic HealthKit sync can), so it fails.
test('a failed saved visit card keeps its read-once state on app return and recovers through an explicit retry', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
  const f = await visitHealthFixture();
  const lifecycle = installSavedVisitReturnFixture();
  const { app, native } = lifecycle;
  const runtime = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  let overlapping = true;
  const readHealthContext: HealthContextReader = (...args) =>
    overlapping
      ? Promise.reject(
          new HealthContextChangedError(
            'Health context changed before publication.',
          ),
        )
      : f.read(...args);
  const reads = jest.fn((appointmentId: string) =>
    loadSavedVisitQuestionState({
      appointmentId,
      records: f.records,
      sourceReader: createLocalHealthEvidenceRepository(f.database),
      readHealthContext,
      registry: new LocalEvidenceReferenceRegistry(),
    }),
  );
  const services = createAiFeatureServices(consent, {});
  const ownership = { isCurrent: () => true, subscribe: () => () => {} };
  const tree = (
    <AppointmentReminderProvider runtime={runtime}>
      <OverviewOwnedArtifacts
        isCurrent={() => true}
        retainedPresentation={() => true}
        ownership={ownership}
        services={services}
        onOpenSource={jest.fn()}
        prepare={undefined}
      >
        <Text>Overview</Text>
        <OverviewVisitArtifactBoundary
          appointment={{ ...f.prepared.appointment }}
          appointmentState="ready"
          loadSaved={reads}
          render={visit => <>{visit}</>}
        />
      </OverviewOwnedArtifacts>
    </AppointmentReminderProvider>
  );
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await f.save();
    view = await render(tree);
    expect(
      await screen.findByText(t('visitQuestions.restore.retry')),
    ).toBeVisible();
    expect(reads).toHaveBeenCalledTimes(1);
    // The overlap has ended, yet an ordinary return still does not read.
    overlapping = false;
    await act(async () => {
      AppState.currentState = 'background';
      for (const notify of [...app]) notify('background');
      for (const notify of [...native]) notify({ kind: 'phase' });
    });
    await act(async () => {
      AppState.currentState = 'active';
      for (const notify of [...app]) notify('active');
      for (const notify of [...native]) notify({ kind: 'foreground' });
    });
    expect(screen.getByText(t('visitQuestions.restore.retry'))).toBeVisible();
    expect(reads).toHaveBeenCalledTimes(1);
    await act(async () =>
      fireEvent.press(
        screen.getByTestId('overview-saved-visit-questions-retry'),
      ),
    );
    expect(await screen.findByText(f.question.questionText)).toBeVisible();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('overview-saved-visit-questions-retry')).toBe(
      null,
    );
  } finally {
    await view?.unmount();
    f.close();
    lifecycle.restore();
    AppState.currentState = previous;
    jest.useRealTimers();
  }
});
