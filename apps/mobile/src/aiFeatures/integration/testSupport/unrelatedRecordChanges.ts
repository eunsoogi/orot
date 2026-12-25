import type { RecordRepository } from '@orot/storage';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { syntheticObservation } from '../../../storage/testSupport/conversationToolLoadFixture';
import { recordViews, viewClock, viewFixtures } from './viewAnswerRecords';

const hour = 3_600_000;
/** None of these edits or deletes a record that an answer used. */
export const unrelatedChanges: Readonly<
  Record<string, (records: RecordRepository) => Promise<unknown>>
> = {
  'the cards of Overview are arranged again': records =>
    saveOverviewMetricSelection(records, [
      'bloodPressure',
      'steps',
      'workouts',
      'sleep',
      'heartRate',
      'bodyMass',
    ]),
  async 'a record of the same kind is added'(records) {
    for (const { view } of recordViews) {
      const { id, appointment } = viewFixtures[view]!.source!;
      if (appointment) continue;
      const row = (await records.get('health_observation', id))!;
      await records.put('health_observation', { ...row, id: 'added-' + id });
    }
  },
  'another record is edited': records =>
    records.put('health_observation', {
      ...syntheticObservation,
      value: { kind: 'quantity', amount: 99, unit: 'count/min' },
    }),
  async 'a nearer visit is added'(records) {
    const visit = (await records.get('appointment', 'visit-1'))!;
    const at = viewClock.getTime() + hour;
    await records.put('appointment', {
      ...visit,
      id: 'visit-0',
      effectiveAt: new Date(at).toISOString(),
      endsAt: new Date(at + hour).toISOString(),
      calendarEventIdentifier: 'synthetic-calendar-0',
    });
  },
  async 'more than a day passes'() {
    jest.setSystemTime(new Date(viewClock.getTime() + 26 * hour));
  },
};
