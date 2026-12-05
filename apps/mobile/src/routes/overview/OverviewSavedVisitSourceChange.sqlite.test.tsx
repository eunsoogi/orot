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
import { visitHealthFixture } from '../../agent/visitQuestions/testing/healthContextFixture';
import { now } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { t } from '../../i18n';

jest.mock('../../ragConversation/conversationExecutionNative');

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

test.each([
  ['an addition inside the cited period', 'synthetic-in-period-addition'],
  ['an edit of the cited record', undefined],
] as const)(
  '%s shows the changed-source warning on At a Glance',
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
      async f => {
        expect(await screen.findByText(f.question.questionText)).toBeVisible();
        const notice = screen.getByTestId('visit-day-provenance');
        expect(notice).toHaveTextContent(t('visitRestore.changed'), {
          exact: false,
        });
      },
    ),
);

test('an unchanged saved list keeps informational provenance off At a Glance', () =>
  renderAfterHealthKitChange(
    async () => {},
    async f => {
      expect(await screen.findByText(f.question.questionText)).toBeVisible();
      expect(screen.queryByTestId('visit-day-provenance')).toBeNull();
    },
  ));

test('a changed period that also lost a record keeps the regenerate guidance without a retry that cannot recover', () =>
  renderAfterHealthKitChange(
    async f => {
      // A deletion moves the deletion generation, so the changed period cannot
      // be shown as reviewed history; reading again fails the same way.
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
    },
    async () => {
      expect(
        await screen.findByText(
          t('visitQuestions.restore.changedHealthContext'),
        ),
      ).toBeVisible();
      expect(
        screen.queryByTestId('overview-saved-visit-questions-retry'),
      ).toBeNull();
    },
  ));
