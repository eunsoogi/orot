import type { HealthContextTopic } from '../../../healthEvidence/healthContext/types';
import { healthKitSample } from '../../../healthkit/commonObservations/testSupport';
import type { CommonObservationFeature } from '../../../healthkit/commonObservations/types';
import { doseSample } from '../../../healthkit/medications/testSupport';
import { sample as sleepSample } from '../../../healthkit/sleep/testSupport/sleepImporterFixtures';
import {
  common,
  definitions,
  doses,
  sleep,
  type F,
} from '../../../healthkit/testSupport/closedAnswerSyncFixture';
import { makeMeasurementObservation } from '../../../storage/testSupport/measurementPeriodFixture';
import type { HealthLookupApp } from './healthLookupApp';

type App = Pick<HealthLookupApp, 'repository'>;
type Write = (app: App) => Promise<unknown>;
// The importers of the app read only the repository of the fixture.
const over = (app: App) => app as unknown as F;

/** Synthetic records inside the period that the lookup reads. */
const mass = (id: string, amount: number) =>
  makeMeasurementObservation(id, 'body_mass', amount, 'kg');
export const addWeight =
  (id: string, amount = 65): Write =>
  app =>
    app.repository.put('health_observation', mass(id, amount));
const imported =
  (feature: CommonObservationFeature) =>
  (id: string, hour: number, value: number): Write =>
  app => {
    const at = `2026-10-04T${hour}:00:00.000Z`;
    return common(feature)(over(app), [
      healthKitSample(feature, { id, value, startDate: at, endDate: at }),
    ]);
  };
export const importRestingHeartRate = imported('restingHeartRate');
const importSteps = imported('steps');
const importSleep =
  (id: string, day: number, categoryValue: number): Write =>
  app =>
    sleep(over(app), [
      sleepSample(id, {
        categoryValue,
        startDate: `2026-10-0${day}T00:30:00.000Z`,
        endDate: `2026-10-0${day}T01:30:00.000Z`,
      }),
    ]);
const importDose =
  (id: string, doseQuantity: number): Write =>
  app =>
    doses(over(app), [{ ...doseSample('taken', 'Health'), id, doseQuantity }]);
const addSymptom =
  (id: string, description: string): Write =>
  app => {
    const at = '2026-10-03T09:00:00.000Z';
    return app.repository.put('symptom_entry', {
      id,
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported', sourceRecordIds: [id] },
      reviewState: { status: 'unreviewed' },
      description,
      status: 'active',
    });
  };

/** For each topic: the record that the lookup finds, one more that it would
 * have read, and an edit and a deletion of the first. */
export const lookupRecords: Readonly<
  Record<
    HealthContextTopic,
    Readonly<Record<'found' | 'added' | 'edited' | 'deleted', Write>>
  >
> = {
  measurements: {
    found: addWeight('first'),
    added: addWeight('second', 66),
    edited: addWeight('first', 70),
    deleted: app => app.repository.delete('health_observation', 'first'),
  },
  medications: {
    async found(app) {
      await definitions(over(app));
      await importDose('first', 1)(app);
    },
    added: importDose('second', 1),
    edited: importDose('first', 2),
    deleted: app => doses(over(app), [], ['first']),
  },
  activity: {
    found: importSteps('first', 10, 700),
    added: importSteps('second', 11, 800),
    edited: importSteps('first', 10, 900),
    deleted: app => common('steps')(over(app), [], ['first']),
  },
  sleep: {
    found: importSleep('first', 2, 3),
    added: importSleep('second', 3, 4),
    edited: importSleep('first', 2, 5),
    deleted: app => sleep(over(app), [], ['first']),
  },
  symptoms: {
    found: addSymptom('first', 'Synthetic symptom'),
    added: addSymptom('second', 'Another synthetic symptom'),
    edited: addSymptom('first', 'Edited synthetic symptom'),
    deleted: app => app.repository.delete('symptom_entry', 'first'),
  },
};
export const lookupTopics = Object.keys(lookupRecords) as HealthContextTopic[];
