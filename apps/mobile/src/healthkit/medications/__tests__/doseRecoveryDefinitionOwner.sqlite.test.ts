import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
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

test.each([
  'stock-like rejection',
  'replay unavailable with live owner',
  'replay unavailable after identical ABA',
  'owner retired between good dose commit and definition transaction',
  'owner retired after actual definition SQL before commit',
] as const)(
  'does not reconcile retired medication definitions: %s',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = healthKitNativeMock();
    const conceptIdentifier = 'synthetic-stale-definition';
    // Native envelopes carry matching concepts; only their synthetic inner anchors differ.
    const oldCursor =
      'medication-dose:eyJhbmNob3IiOiJzeW50aGV0aWMtaW52YWxpZC1pbm5lciIsImNvbmNlcHRzIjpbInN5bnRoZXRpYy1zdGFsZS1kZWZpbml0aW9uIl19';
    const nextCursor =
      'medication-dose:eyJhbmNob3IiOiJzeW50aGV0aWMtcmVjb3ZlcmVkLWlubmVyIiwiY29uY2VwdHMiOlsic3ludGhldGljLXN0YWxlLWRlZmluaXRpb24iXX0=';
    const hasSafeDose = mode.startsWith('owner retired');
    let queuedSelection: Promise<void> | undefined;
    let sawSafeDoseCommit = false;
    let sawOldDefinitionWrite = false;
    const database: SqlDatabase = {
      execute: connection.database.execute,
      async transaction(run) {
        let wroteNewCursor = false;
        await connection.database.transaction(tx =>
          run({
            ...tx,
            async execute(query, parameters) {
              const result = await tx.execute(query, parameters);
              if (
                parameters?.includes(nextCursor) &&
                /INSERT\s+INTO\s+healthkit_sync_checkpoints\b/i.test(query)
              )
                wroteNewCursor = true;
              if (
                mode ===
                  'owner retired after actual definition SQL before commit' &&
                /INSERT\s+(?:OR\s+\w+\s+)?INTO\s+medication_definitions\b/i.test(
                  query,
                )
              ) {
                sawOldDefinitionWrite = true;
                queuedSelection = selected(false).then(() => selected(true));
              }
              return result;
            },
          }),
        );
        if (
          wroteNewCursor &&
          mode ===
            'owner retired between good dose commit and definition transaction'
        ) {
          sawSafeDoseCommit = true;
          await selected(false);
          await selected(true);
        }
      },
    };
    const repository = createRecordRepository(database);
    const selected = (on: boolean) =>
      saveHealthKitAutoSyncSelection(
        repository,
        on ? ['medications'] : [],
        () => now,
      );
    try {
      await runMigrations(connection.database);
      await selected(true);
      await repository.transaction(async writer => {
        await writer.putSyncCheckpoint({
          key: DOSE_EVENT_CHECKPOINT_KEY,
          value: oldCursor,
          updatedAt: now,
        });
        await writer.put('dose_event', existingDose('already-imported'));
      });
      native.queryMedicationDefinitions.mockResolvedValueOnce({
        availability: 'available',
        status: 'completed',
        readAuthorization: 'notObservable',
        completeSnapshot: true,
        medications: [
          {
            conceptIdentifier,
            displayText: 'Synthetic catalog response',
            generalForm: 'tablet',
            isArchived: false,
            hasSchedule: false,
          },
        ],
      });
      native.querySampleChanges.mockRejectedValueOnce({
        code:
          mode === 'stock-like rejection'
            ? 'INVALID_CURSOR'
            : 'INVALID_MEDICATION_DOSE_ANCHOR',
      });
      native.querySampleChanges.mockImplementationOnce(async () => {
        if (mode === 'replay unavailable after identical ABA') {
          await selected(false);
          await selected(true);
        }
        return hasSafeDose
          ? page([doseSample('taken', 'Synthetic source')], nextCursor)
          : {
              availability: 'unavailable',
              status: 'notRun',
              readAuthorization: 'notObservable',
            };
      });
      const result = await runPreviouslyRequestedHealthKit(
        {
          repository,
          healthKit: createHealthKitClient(native, 'ios'),
          now: () => now,
          progressOwnerCurrent: () => true,
        },
        'automatic',
      );
      if (
        mode ===
        'owner retired between good dose commit and definition transaction'
      )
        expect(sawSafeDoseCommit).toBe(true);
      if (mode === 'owner retired after actual definition SQL before commit') {
        expect(sawOldDefinitionWrite).toBe(true);
        await queuedSelection;
      }
      if (!hasSafeDose) expect(result.status).toBe('retryable');
      expect(native.querySampleChanges).toHaveBeenCalledTimes(
        mode === 'stock-like rejection' ? 1 : 2,
      );
      expect(native.requestReadAuthorization).not.toHaveBeenCalled();
      expect(
        await repository.getSyncCheckpoint(DOSE_EVENT_CHECKPOINT_KEY),
      ).toMatchObject({
        value: hasSafeDose ? nextCursor : oldCursor,
        updatedAt: now,
      });
      expect(
        await repository.getSyncCheckpoint(
          healthKitAutoSyncCheckpointKey('medications'),
        ),
      ).toMatchObject({ value: 'requested', updatedAt: now });
      const ids = (await repository.list('dose_event')).map(r => r.id);
      expect(ids).toContain('healthkit-dose-event:already-imported');
      expect(ids).toHaveLength(hasSafeDose ? 2 : 1);
      const observed = (await repository.list('medication_definition')).map(
        r => r.medicationConceptIdentifier,
      );
      expect(observed).toEqual(
        mode === 'replay unavailable with live owner'
          ? [conceptIdentifier]
          : [],
      );
    } finally {
      connection.close();
    }
  },
);
