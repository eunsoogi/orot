import type { SqlDatabase } from '@orot/storage';
import * as linked from '../dailyLinkedSource';
import { quarantineMemory } from '../../../storage/agentMemoryParentQuarantine';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { readDailyReportSnapshot } from '../../../healthEvidence/healthContext/dailyReportSnapshot';
import { RetainedSourceInvalidError } from '../retainedSourceError';
import { prepareLinkedRows } from './dailyLinkedRows';
import { interleaveDailyReportSave } from './dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportObservation,
} from './dailyReportFailureStageFixtures';

/** Real migrated storage establishes the reviewed link before its exact quarantine. */
export async function prepareDailyLinkedSaveProof(
  database: SqlDatabase,
  link: 'absent' | 'refused' | 'unasked' | 'admitted',
) {
  const seeded = link === 'refused' || link === 'admitted';
  if (!seeded) await prepareReportDatabase(database);
  const memory = seeded
    ? (await prepareLinkedRows(database)).memory
    : undefined;
  const rawMemory = async () =>
    (await database.execute('SELECT * FROM agent_memory_records ORDER BY id'))
      .rows;
  const originalMemory = await rawMemory();
  expect(originalMemory).toHaveLength(Number(seeded));

  const window = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: '2035-01-01T12:00:00Z',
  });
  if (window.status !== 'ready') throw new Error('Missing report day');
  const snapshot = () => readDailyReportSnapshot(database, window.context, {});
  const anchor = (await snapshot()).lineage.find(
    item => item.localId === reportObservation.id,
  );
  if (!anchor) throw new Error('Missing actual report anchor');
  const actualRead = linked.readDailyLink;
  const checkedLink = () =>
    actualRead(
      database,
      appDataReads.memory,
      window.context,
      anchor,
      () => true,
    );
  const retireLink = async () => {
    if (!memory) throw new Error('Missing synthetic memory');
    await quarantineMemory(database, memory);
    await expect(checkedLink()).rejects.toBeInstanceOf(
      RetainedSourceInvalidError,
    );
    expect(await rawMemory()).toEqual(originalMemory);
  };
  if (memory) {
    expect(await checkedLink()).toMatchObject({ id: memory.id });
    if (link === 'refused') await retireLink();
  }
  /** Use the existing real SQLite save-race owner: the second outer generation
   * read belongs to the refresh after the first writer refused mutation drift. */
  const retryRaceDatabase = () => {
    let retired = false;
    let priorAttempts = 0;
    const interleaving = interleaveDailyReportSave(database, {
      async afterProof(reads) {
        if (reads !== 2) return;
        priorAttempts = interleaving.observations().saveAttempts;
        expect(await checkedLink()).toMatchObject({ id: memory?.id });
        await retireLink();
        retired = true;
      },
      beforeWrite() {},
      didWrite() {},
      didCommit() {},
    });
    return {
      ...interleaving,
      verify() {
        expect(priorAttempts).toBe(1);
        expect(retired).toBe(true);
        expect(interleaving.observations()).toEqual({
          reads: 2,
          saveAttempts: 2,
          writes: 0,
        });
      },
    };
  };
  return {
    memory,
    rawMemory,
    originalMemory,
    snapshot,
    checkedLink,
    retireLink,
    retryRaceDatabase,
  };
}
