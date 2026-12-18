import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { runPreviouslyRequestedHealthKit } from '../../autoSync';
import {
  healthKitAutoSyncCheckpointKey,
  saveHealthKitAutoSyncSelection,
} from '../../autoSyncCheckpoint';
import { createHealthKitClient } from '../../client';
import { healthKitNativeMock } from '../../testSupport/healthKitNativeMock';
import { DOSE_EVENT_CHECKPOINT_KEY } from '../syncTypes';
import { doseSample, existingDose, now, page } from '../testSupport';

const scoped = 'medication-dose:synthetic-original';
const pageOne = 'medication-dose:synthetic-first';
const final = 'medication-dose:synthetic-final';
const replaced = 'medication-dose:synthetic-new-owner';
const optIn = healthKitAutoSyncCheckpointKey('medications');
const invalidInner = { code: 'INVALID_MEDICATION_DOSE_ANCHOR' };
const failureCases = {
  'malformed native response': 1,
  'untyped cursor rejection': 1,
  'HealthKit query failure': 1,
  'changed repository owner': 1,
  'replacement before retry': 1,
  'opt-out before retry': 1,
  'off and back on while definitions load': 1,
  'second anchor rejection': 2,
  'opt-out during retry': 2,
  'replacement in write queue': 2,
  'unscoped retry response': 2,
  'reset returned no native advancement': 2,
  'no owner witness': 1,
  'catalog expands before the reset': 2,
  'catalog expands during continuation': 3,
} as const;

const cases: readonly (readonly [string, number])[] = [
  ['recovered', 3],
  ...Object.entries(failureCases),
];

test.each(cases)(
  'checks authority for saved medication anchor replay: %s',
  async (mode, count) => {
    const connection = openSqliteTestDatabase(':memory:');
    const repository = createRecordRepository(connection.database);
    const native = healthKitNativeMock();
    const client = createHealthKitClient(native, 'ios');
    let ownerCurrent = true;
    let replaceAtNextWrite = false;
    const replaceCursor = () =>
      repository.transaction(writer =>
        writer.putSyncCheckpoint({
          key: DOSE_EVENT_CHECKPOINT_KEY,
          value: replaced,
          updatedAt: now,
        }),
      );
    const transaction: typeof repository.transaction = async operation => {
      // Exercise the authority check inside the writer, not just before queueing.
      if (replaceAtNextWrite) {
        replaceAtNextWrite = false;
        await replaceCursor();
      }
      return repository.transaction(operation);
    };
    const selectedRepository =
      mode === 'replacement in write queue'
        ? { ...repository, transaction }
        : repository;
    const select = (on: boolean) =>
      saveHealthKitAutoSyncSelection(
        selectedRepository,
        on ? ['medications'] : [],
        () => now,
      );
    const historical = 'synthetic-historical-concept';
    try {
      await runMigrations(connection.database);
      await select(true);
      await repository.transaction(async writer => {
        await writer.putSyncCheckpoint({
          key: DOSE_EVENT_CHECKPOINT_KEY,
          value: scoped,
          updatedAt: now,
        });
        await writer.put('dose_event', existingDose('already-imported'));
        await writer.put('medication_definition', {
          id: 'healthkit-medication:' + historical,
          ingestedAt: now,
          provenance: {
            origin: 'imported',
            sourceRecordIds: [historical],
            source: { system: 'healthkit' },
          },
          reviewState: { status: 'unreviewed' },
          medicationConceptIdentifier: historical,
          displayText: 'Synthetic prior medication',
          generalForm: 'tablet',
          isArchived: false,
          hasSchedule: false,
        });
      });
      if (mode === 'off and back on while definitions load') {
        native.queryMedicationDefinitions.mockImplementationOnce(async () => {
          await select(false);
          await select(true);
          return {
            availability: 'available',
            status: 'completed',
            readAuthorization: 'notObservable',
            completeSnapshot: true,
            medications: [],
          };
        });
      }
      native.querySampleChanges.mockImplementationOnce(async () => {
        if (mode === 'malformed native response') return page([], '');
        if (mode === 'untyped cursor rejection')
          throw { code: 'INVALID_CURSOR' };
        if (mode === 'HealthKit query failure')
          throw { code: 'HEALTHKIT_QUERY_FAILED' };
        if (mode === 'changed repository owner') ownerCurrent = false;
        if (mode === 'replacement before retry') await replaceCursor();
        if (mode === 'opt-out before retry') await select(false);
        throw invalidInner;
      });
      native.querySampleChanges.mockImplementationOnce(async () => {
        if (mode === 'second anchor rejection') throw invalidInner;
        if (mode === 'catalog expands before the reset')
          throw { code: 'HEALTHKIT_QUERY_FAILED' };
        if (mode === 'opt-out during retry') await select(false);
        if (mode === 'replacement in write queue') replaceAtNextWrite = true;
        // Native preserves the original envelope when it receives no new anchor.
        if (mode === 'reset returned no native advancement')
          return page([], scoped);
        return page(
          [doseSample('taken', 'Synthetic source')],
          mode === 'unscoped retry response' ? 'wrong-cursor' : pageOne,
          [],
          true,
        );
      });
      native.querySampleChanges.mockImplementationOnce(async () => {
        if (mode === 'catalog expands during continuation')
          throw { code: 'HEALTHKIT_QUERY_FAILED' };
        return page([], final);
      });
      const result = await runPreviouslyRequestedHealthKit(
        {
          repository: selectedRepository,
          healthKit: client,
          now: () => now,
          ...(mode === 'no owner witness'
            ? {}
            : { progressOwnerCurrent: () => ownerCurrent }),
        },
        'automatic',
      );
      expect(native.querySampleChanges).toHaveBeenCalledTimes(count);
      expect(native.requestReadAuthorization).not.toHaveBeenCalled();
      expect(native.requestReadAuthorizations).not.toHaveBeenCalled();
      const requests = native.querySampleChanges.mock.calls.map(
        ([query]) => query,
      );
      expect(requests[0]).toMatchObject({
        cursor: scoped,
        medicationConceptIdentifiers: [historical],
      });
      expect(requests[0]?.freezeMedicationDoseScope).toBeUndefined();
      if (count >= 2)
        expect(requests[1]).toEqual({
          ...requests[0],
          resetAnchor: true,
          freezeMedicationDoseScope: true,
        });
      if (count >= 3) {
        expect(requests[2]).toMatchObject({
          cursor: pageOne,
          freezeMedicationDoseScope: true,
        });
        expect(requests[2]?.resetAnchor).toBeUndefined();
      }
      const rows = await repository.list('dose_event');
      expect(
        rows.some(row => row.id === 'healthkit-dose-event:already-imported'),
      ).toBe(true);
      if (mode === 'recovered') {
        expect(result.status).toBe('complete');
        expect(rows).toHaveLength(2);
      } else {
        expect(result.status).not.toBe('complete');
        expect(rows).toHaveLength(
          mode === 'catalog expands during continuation' ? 2 : 1,
        );
      }
      const checkpoint = await repository.getSyncCheckpoint(
        DOSE_EVENT_CHECKPOINT_KEY,
      );
      expect(checkpoint?.value).toBe(
        mode === 'recovered'
          ? final
          : mode === 'catalog expands during continuation'
            ? pageOne
            : mode === 'replacement before retry' ||
                mode === 'replacement in write queue'
              ? replaced
              : scoped,
      );
      if (mode === 'opt-out during retry' || mode === 'opt-out before retry')
        expect((await repository.getSyncCheckpoint(optIn))?.value).toBe(
          'disabled',
        );
    } finally {
      connection.close();
    }
  },
);

test('the request validator does not expose frozen recovery on other lanes or without a cursor', async () => {
  const native = healthKitNativeMock();
  const client = createHealthKitClient(native, 'ios');
  const nonMedication = {
    feature: 'steps',
    sampleKind: 'steps',
    limit: 10,
  } as const;
  const medication = {
    feature: 'medications',
    sampleKind: 'medicationDoseEvents',
    limit: 10,
  } as const;
  for (const query of [
    {
      ...nonMedication,
      cursor: scoped,
      freezeMedicationDoseScope: true as const,
    },
    { ...medication, cursor: null, freezeMedicationDoseScope: true as const },
  ]) {
    const failure = await client
      .querySampleChanges(query)
      .catch(error => error);
    expect(failure).toMatchObject({ code: 'INVALID_REQUEST' });
  }
  expect(native.querySampleChanges).not.toHaveBeenCalled();
});
