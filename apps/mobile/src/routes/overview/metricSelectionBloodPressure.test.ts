import { MemoryObservationRepository } from '../../healthkit/commonObservations/testSupport';
import {
  defaultOverviewMetrics,
  loadOverviewMetricSelection,
  loadOverviewWidgetSelection,
  metricSelectionKey,
  overviewMetricChoices,
  saveOverviewMetricSelection,
  saveOverviewWidgetSelection,
  snapshotOverviewMetricSelection,
  widgetSelectionKey,
} from './metricSelection';

async function stored(key: string, value: unknown) {
  const repository = new MemoryObservationRepository();
  await repository.transaction(writer =>
    writer.putSyncCheckpoint({
      key,
      value: JSON.stringify(value),
      updatedAt: '2026-12-07T00:00:00.000Z',
    }),
  );
  return repository;
}

test('offers blood pressure after workouts without changing the defaults (AC-S1)', async () => {
  expect(overviewMetricChoices).toEqual([
    'sleep',
    'heartRate',
    'bodyMass',
    'steps',
    'workouts',
    'bloodPressure',
  ]);
  expect(defaultOverviewMetrics).toEqual(['sleep', 'heartRate']);
  expect(snapshotOverviewMetricSelection(['bloodPressure'])).toEqual([
    'bloodPressure',
  ]);
  for (const previous of [
    ['sleep', 'heartRate'],
    ['steps', 'bodyMass', 'sleep'],
  ])
    await expect(
      loadOverviewMetricSelection(await stored(metricSelectionKey, previous)),
    ).resolves.toEqual(previous);
  await expect(
    loadOverviewMetricSelection(new MemoryObservationRepository()),
  ).resolves.toEqual(['sleep', 'heartRate']);
});

test('saves blood pressure in order in both preference keys (AC-S2)', async () => {
  const repository = new MemoryObservationRepository();
  await saveOverviewMetricSelection(repository, ['sleep', 'bloodPressure']);
  await expect(loadOverviewMetricSelection(repository)).resolves.toEqual([
    'sleep',
    'bloodPressure',
  ]);
  await saveOverviewWidgetSelection(repository, [
    'bloodPressure',
    'health-summary',
    'sleep',
  ]);
  await expect(loadOverviewMetricSelection(repository)).resolves.toEqual([
    'bloodPressure',
    'sleep',
  ]);
  await expect(loadOverviewWidgetSelection(repository)).resolves.toEqual([
    'bloodPressure',
    'health-summary',
    'sleep',
  ]);
});

test('saving still rejects blood pressure alone, repeats and unknown IDs (AC-S3)', async () => {
  const repository = await stored(metricSelectionKey, ['sleep', 'steps']);
  for (const invalid of [
    ['bloodPressure'],
    ['bloodPressure', 'bloodPressure'],
    ['sleep', 'bloodPressure', 'sleep'],
    ['sleep', 'bloodGlucose'],
  ])
    await expect(
      saveOverviewMetricSelection(repository, invalid as never),
    ).rejects.toThrow('Invalid Home metric selection.');
  await expect(loadOverviewMetricSelection(repository)).resolves.toEqual([
    'sleep',
    'steps',
  ]);
});

test('a malformed widget sidecar neither shows nor hides blood pressure (AC-S4)', async () => {
  const repository = await stored(metricSelectionKey, [
    'sleep',
    'bloodPressure',
  ]);
  await repository.transaction(writer =>
    writer.putSyncCheckpoint({
      key: widgetSelectionKey,
      value: '{"version":2,"widgets":["sleep"]}',
      updatedAt: '2026-12-07T00:00:00.000Z',
    }),
  );
  await expect(loadOverviewWidgetSelection(repository)).resolves.toEqual([
    'sleep',
    'bloodPressure',
  ]);
});

describe('a selection written by a newer app version still loads', () => {
  test('drops unknown IDs and keeps the known order', async () => {
    const repository = await stored(metricSelectionKey, [
      'sleep',
      'bloodGlucose',
      'bloodPressure',
      'steps',
    ]);
    await expect(loadOverviewMetricSelection(repository)).resolves.toEqual([
      'sleep',
      'bloodPressure',
      'steps',
    ]);
  });

  test('uses the defaults when no known metric remains', async () => {
    const repository = await stored(metricSelectionKey, [
      'bloodGlucose',
      'oxygenSaturation',
    ]);
    await expect(loadOverviewMetricSelection(repository)).resolves.toEqual([
      'sleep',
      'heartRate',
    ]);
    // Too few known metrics after dropping is the same case.
    await expect(
      loadOverviewMetricSelection(
        await stored(metricSelectionKey, ['bloodGlucose', 'steps']),
      ),
    ).resolves.toEqual(['sleep', 'heartRate']);
  });

  test('keeps the first of repeated IDs', async () => {
    const repository = await stored(metricSelectionKey, [
      'steps',
      'sleep',
      'steps',
      'bloodPressure',
    ]);
    await expect(loadOverviewMetricSelection(repository)).resolves.toEqual([
      'steps',
      'sleep',
      'bloodPressure',
    ]);
  });

  test('keeps known widgets and explicit report visibility from the sidecar', async () => {
    const repository = await stored(metricSelectionKey, [
      'sleep',
      'bloodGlucose',
      'steps',
    ]);
    await repository.transaction(writer =>
      writer.putSyncCheckpoint({
        key: widgetSelectionKey,
        value: JSON.stringify({
          version: 1,
          widgets: ['steps', 'bloodGlucose', 'possibilities', 'sleep'],
        }),
        updatedAt: '2026-12-07T00:00:00.000Z',
      }),
    );
    await expect(loadOverviewWidgetSelection(repository)).resolves.toEqual([
      'sleep',
      'steps',
      'possibilities',
    ]);
  });
});
