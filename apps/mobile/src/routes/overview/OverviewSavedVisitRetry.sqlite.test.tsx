import '../../../test-support/mocks/conversationExecution';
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
import { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { t } from '../../i18n';

// Synthetic data on real SQLite. The first read fails in storage.
// #3150: one '다시 불러오기' re-read; when it fails again the card stays
// failed with the button. Reading saves nothing.
test.each(['recovers', 'fails again'] as const)(
  'a failed saved visit card keeps its read-once state on app return; an explicit re-read %s',
  async outcome => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture();
    const lifecycle = installSavedVisitReturnFixture();
    const { app, native } = lifecycle;
    const runtime = createAppointmentReminderRuntime(async () =>
      createAppointmentRepository(f.records, f.database),
    );
    // Display reads no period; the first read fails in storage instead.
    let failing = true;
    const records = {
      ...f.records,
      list: ((kind: Parameters<typeof f.records.list>[0]) =>
        failing && kind === 'visit_question'
          ? Promise.reject(new Error('Synthetic storage failure.'))
          : f.records.list(kind)) as typeof f.records.list,
    };
    const reads = jest.fn((appointmentId: string) =>
      loadSavedVisitQuestionState({
        appointmentId,
        records,
        sourceReader: createLocalHealthEvidenceRepository(f.database),
        readHealthContext: f.read,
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
      // Storage has recovered, yet an ordinary return still does not read.
      failing = false;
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
      const retry = 'overview-saved-visit-questions-retry';
      expect(screen.getByTestId(retry)).toHaveTextContent('다시 불러오기');
      const saved = (
        await f.database.execute('SELECT COUNT(*) AS n FROM visit_questions')
      ).rows[0]?.n;
      failing = outcome === 'fails again';
      await act(async () => fireEvent.press(screen.getByTestId(retry)));
      if (outcome === 'recovers') {
        expect(await screen.findByText(f.question.questionText)).toBeVisible();
        expect(screen.queryByTestId(retry)).toBe(null);
      } else {
        expect(
          await screen.findByText(t('visitQuestions.restore.retry')),
        ).toBeVisible();
        expect(screen.getByTestId(retry)).toBeVisible();
      }
      expect(reads).toHaveBeenCalledTimes(2);
      expect(
        (await f.database.execute('SELECT COUNT(*) AS n FROM visit_questions'))
          .rows[0]?.n,
      ).toBe(saved);
    } finally {
      await view?.unmount();
      f.close();
      lifecycle.restore();
      AppState.currentState = previous;
      jest.useRealTimers();
    }
  },
);
