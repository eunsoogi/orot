import type { Appointment } from '@orot/storage';
import { savedOverviewQuestions } from '../../../../test-helpers/overviewFixtures';
import { AppointmentReminderProvider } from '../../../appointmentReminders/AppointmentReminderContext';
import { VisitDayQuestionsRoute } from '../../VisitDayQuestionsRoute';

// Use a fresh mocked route owner for every visit-day reader case.
export const appointment: Appointment = {
  id: 'visit',
  effectiveAt: '2035-06-02T00:00:00Z',
  recordedAt: '2026-10-20T09:00:00Z',
  ingestedAt: '2026-10-20T09:00:00Z',
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  status: 'scheduled',
  clinicLabel: 'Synthetic clinic',
};
export function fixture(
  load = jest.fn(async () =>
    savedOverviewQuestions('visit', ['Synthetic question']),
  ),
  onOpenPreparation?: () => void,
) {
  const runtime = {
    list: jest.fn(async () => [appointment]),
    visitDayExpectedStarts: new Map<string, number>(),
    overviewPreparationTargets: new Map([['route', 'visit']]),
  };
  const view = () => (
    <AppointmentReminderProvider runtime={runtime as never}>
      <VisitDayQuestionsRoute
        routeKey="route"
        loadSavedQuestions={load}
        onOpenPreparation={onOpenPreparation}
      />
    </AppointmentReminderProvider>
  );
  return { runtime, load, view };
}
