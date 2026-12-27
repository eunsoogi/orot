import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import {
  prepareReportDatabase,
  reportObservation,
  reportProvider,
} from './dailyReportFailureStageFixtures';

/** Seed the exact historical members and optionally edit one after the writer reply. */
export async function prepareDailyGraphAtomicSources(
  database: SqlDatabase,
  editSourceOnWrite: boolean,
) {
  await prepareReportDatabase(database);
  const repository = createRecordRepository(database);
  const today = {
    ...reportObservation,
    concept: 'body_mass',
    value: { kind: 'quantity' as const, amount: 70, unit: 'kg' },
  };
  await repository.put('health_observation', today);
  for (const [index, date] of [
    '2034-12-29',
    '2034-12-30',
    '2034-12-31',
  ].entries()) {
    const time = date + 'T01:00:00Z';
    await repository.put('health_observation', {
      ...today,
      id: 'historical-' + index,
      effectiveAt: time,
      recordedAt: time,
      ingestedAt: time,
      value: { kind: 'quantity', amount: 65 + index, unit: 'kg' },
    });
  }
  const window = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: '2035-01-01T12:00:00Z',
  });
  if (window.status !== 'ready') throw new Error('Missing synthetic day.');
  const model = reportProvider('{"type":"result","value":{"indexes":[0,1]}}');
  const actualGenerate = model.generate.bind(model);
  const generate = jest
    .spyOn(model, 'generate')
    .mockImplementation(async (...args) => {
      const response = await actualGenerate(...args);
      if (editSourceOnWrite) {
        const time = '2034-12-29T01:00:00Z';
        await repository.put('health_observation', {
          ...today,
          id: 'historical-0',
          effectiveAt: time,
          recordedAt: time,
          ingestedAt: time,
          value: { kind: 'quantity', amount: 80, unit: 'kg' },
        });
      }
      return response;
    });
  return { window, model, generate };
}
