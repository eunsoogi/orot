import '../../../test-support/mocks/conversationExecution';
import { render, screen } from '@testing-library/react-native';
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
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { t } from '../../i18n';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;

/** Saves the synthetic question, applies one committed HealthKit change, and
 * renders At a Glance's saved visit card over real SQLite. */
async function renderAfterHealthKitChange(
  change: (f: Fixture) => Promise<void>,
  check: (f: Fixture) => Promise<void>,
) {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
  const f = await visitHealthFixture();
  const lifecycle = installSavedVisitReturnFixture();
  const runtime = createAppointmentReminderRuntime(async () =>
    createAppointmentRepository(f.records, f.database),
  );
  const reads = jest.fn((appointmentId: string) =>
    loadSavedVisitQuestionState({
      appointmentId,
      records: f.records,
      sourceReader: createLocalHealthEvidenceRepository(f.database),
      readHealthContext: f.read,
      registry: new LocalEvidenceReferenceRegistry(),
    }),
  );
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await f.save();
    // The HealthKit commit runs on real timers, as a sync does.
    jest.useRealTimers();
    await change(f);
    jest.useFakeTimers({ now: new Date(now) });
    view = await render(
      <AppointmentReminderProvider runtime={runtime}>
        <OverviewOwnedArtifacts
          isCurrent={() => true}
          retainedPresentation={() => true}
          ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
          services={createAiFeatureServices(consent, {})}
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
      </AppointmentReminderProvider>,
    );
    await check(f);
    expect(reads).toHaveBeenCalledTimes(1);
  } finally {
    await view?.unmount();
    f.close();
    lifecycle.restore();
    AppState.currentState = previous;
    jest.useRealTimers();
  }
}

const shownAsSaved = async (f: Fixture) => {
  expect(await screen.findByText(f.question.questionText)).toBeVisible();
  // Display checks no source, so no changed-source or regenerate notice shows.
  expect(screen.queryByTestId('visit-day-provenance')).toBeNull();
  expect(
    screen.queryByText(t('visitQuestions.restore.changedHealthContext')),
  ).toBeNull();
  expect(
    screen.queryByTestId('overview-saved-visit-questions-retry'),
  ).toBeNull();
};

test.each([
  ['an addition inside the cited period', 'synthetic-in-period-addition'],
  ['an edit of the cited record', undefined],
] as const)(
  'after %s, At a Glance shows the saved question as saved',
  (_label, addedId) =>
    renderAfterHealthKitChange(
      f =>
        commitHealthKitChanges(f.records, async writer => {
          await writer.put(
            'health_observation',
            addedId
              ? {
                  ...f.observation,
                  id: addedId,
                  effectiveAt: '2026-10-02T01:00:00Z',
                }
              : {
                  ...f.observation,
                  value: { kind: 'quantity', amount: 91, unit: 'count/min' },
                },
          );
          return 0;
        }).then(() => undefined),
      shownAsSaved,
    ),
);

test('an unchanged saved list keeps informational provenance off At a Glance', () =>
  renderAfterHealthKitChange(async () => {}, shownAsSaved));

test('a changed period after an unrelated deletion still shows the saved question', () =>
  renderAfterHealthKitChange(async f => {
    const outside = {
      ...f.observation,
      id: 'synthetic-outside-period',
      effectiveAt: '2012-01-01T00:00:00Z',
    };
    await commitHealthKitChanges(f.records, async writer => {
      await writer.put('health_observation', outside);
      return 0;
    });
    await commitHealthKitChanges(f.records, async writer => {
      await writer.put('health_observation', {
        ...f.observation,
        id: 'synthetic-in-period-addition',
        effectiveAt: '2026-10-02T01:00:00Z',
      });
      await writer.delete('health_observation', outside.id);
      return 1;
    });
  }, shownAsSaved));
