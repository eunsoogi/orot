import { DeviceEventEmitter } from 'react-native';
import { chunkStructuredRecord } from '@orot/rag';
import {
  document,
  installFingerprint,
  store,
} from '../../../storage/testSupport/vectorStore';
import { REMOVED_CHUNKS_TABLE } from '../../../storage/ragEmbeddingSchemaShape';
import { installConversationExecution } from '../../../../test-support/installConversationExecution';
import { canonicalFixture } from '../../../storage/testSupport/scopedDerivedCounterFixture';
import { prepareDailyReportGeneration } from '../../../healthEvidence/healthContext/dailyReportGenerationPreparation';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createDailyScopedSnapshotOwner } from '../../../healthEvidence/healthContext/dailyReportScopedSnapshot';
import { ScopedHealthRun } from '../../../healthEvidence/healthContext/scopedHealthRun';
import {
  dailyScopedSnapshotIssued,
  sameDailyScopedSnapshotReceipt,
} from '../../../healthEvidence/healthContext/dailyReportScopedProofRegistry';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import {
  edited,
  outside,
  includedAfterProof,
} from '../testSupport/dailyReportAtomicSaveDatabase';

async function fixture() {
  const f = await canonicalFixture();
  const controller = new AbortController();
  const run = new ScopedHealthRun(controller.signal);
  let available = true;
  const restore = installConversationExecution(async () => available);
  const protect = (value: boolean) => {
    available = value;
    DeviceEventEmitter.emit('ConversationExecutionChanged', {
      kind: 'protectedData',
      available,
    });
  };
  const close = async () => {
    await run.dispose();
    restore();
    f.close();
  };
  try {
    await f.repository.put('health_observation', reportObservation);
    const unrelated = outside('outside-report-day');
    await f.repository.put('health_observation', unrelated);
    await prepareDailyReportGeneration(f.database);
    const day = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (day.status !== 'ready') throw Error('Invalid synthetic day');
    const owner = createDailyScopedSnapshotOwner(f.database, run);
    const args = [day.context, {}, controller.signal] as const;
    const original = await owner.read(...args);
    expect(dailyScopedSnapshotIssued(original)).toBe(true);
    expect(
      original.sourceSnapshot.records.some(
        record => record.recordId === reportObservation.id,
      ),
    ).toBe(true);
    return { ...f, owner, original, args, unrelated, protect, close };
  } catch (error) {
    await close();
    throw error;
  }
}

test.each([
  'unchanged',
  'outside-edit',
  'outside-delete',
  'outside-add',
  'inside-edit',
  'inside-delete',
  'inside-add',
  'inside-aba',
  'inside-add-delete',
] as const)(
  'actual Daily scoped owner does not lose its original event interval (%s)',
  async change => {
    const f = await fixture();
    try {
      const put = (value: typeof reportObservation) =>
        f.repository.put('health_observation', value);
      const drop = (id: string) =>
        f.repository.delete('health_observation', id);
      if (change === 'outside-edit')
        await put({ ...f.unrelated, value: edited.value });
      if (change === 'outside-delete') await drop(f.unrelated.id);
      if (change === 'outside-add')
        await put(outside('new-outside-report-day'));
      if (change === 'inside-edit' || change === 'inside-aba')
        await put(edited);
      if (change === 'inside-aba') await put(reportObservation);
      if (change === 'inside-delete') await drop(reportObservation.id);
      if (change === 'inside-add' || change === 'inside-add-delete')
        await put(includedAfterProof);
      if (change === 'inside-add-delete') await drop(includedAfterProof.id);
      const proof = await f.owner.inspect(f.original, ...f.args);
      if (change.startsWith('inside')) {
        expect(proof?.status).not.toBe('equivalent');
      } else {
        expect(proof?.status).toBe('equivalent');
        if (proof?.status !== 'equivalent')
          throw Error('Missing original scoped receipt');
        expect(sameDailyScopedSnapshotReceipt(f.original, proof.snapshot)).toBe(
          true,
        );
      }
    } finally {
      await f.close();
    }
  },
);

test('an actual protected data loss ends only the original live source receipt, not a later new read', async () => {
  const f = await fixture();
  try {
    expect((await f.owner.inspect(f.original, ...f.args))?.status).toBe(
      'equivalent',
    );
    f.protect(false);
    expect((await f.owner.inspect(f.original, ...f.args))?.status).toBe(
      'retired',
    );
    f.protect(true);
    expect((await f.owner.inspect(f.original, ...f.args))?.status).toBe(
      'retired',
    );
  } finally {
    await f.close();
  }
});

test('Daily original raw scope survives stock derived ranking cache writes, not a removal fence', async () => {
  const f = await fixture();
  installFingerprint();
  try {
    const source = chunkStructuredRecord(
      'health_observation',
      reportObservation,
    );
    const original = document(source);
    expect(await store(f.database).vectors.addDocuments([original])).toEqual([
      original.id,
    ]);
    const vectors = store(f.database).vectors;
    expect(await vectors.addVectors([[0, 1]], [original])).toEqual([
      original.id,
    ]);
    expect(
      await vectors.similaritySearchVectorWithScore([0, 1], 1, {
        candidates: [source],
      }),
    ).toEqual([[original, 1]]);
    expect(
      await f.repository.get('health_observation', reportObservation.id),
    ).toEqual(reportObservation);
    const checked = await f.owner.inspect(f.original, ...f.args);
    expect(checked?.status).toBe('equivalent');
    if (checked?.status !== 'equivalent')
      throw Error('Missing original scoped receipt');
    expect(sameDailyScopedSnapshotReceipt(f.original, checked.snapshot)).toBe(
      true,
    );
    await vectors.delete({ ids: [source.id] });
    expect(
      (
        await f.database.execute(
          `SELECT chunk_id FROM ${REMOVED_CHUNKS_TABLE} WHERE chunk_id=?`,
          [source.id],
        )
      ).rows,
    ).toEqual([{ chunk_id: original.id }]);
    expect((await f.owner.inspect(f.original, ...f.args))?.status).not.toBe(
      'equivalent',
    );
  } finally {
    await f.close();
  }
});
