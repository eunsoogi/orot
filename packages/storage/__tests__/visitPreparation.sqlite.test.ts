import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createAppointmentRepository,
  createRecordRepository,
  readVisitPreparation,
  runMigrations,
  saveVisitPreparation,
} from '../src';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

const when = '2027-06-02T12:00:00.000Z';
const later = '2027-06-03T12:00:00.000Z';
const metadata = {
  ingestedAt: when,
  provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' as const },
};
const preparation = {
  appointmentDate: when,
  questions: [
    { id: 'second', revision: 'r2', text: 'Edited question?', included: true },
    { id: 'first', revision: 'r1', text: 'Optional question?', included: false },
  ],
  sourceIds: ['report'],
  note: 'Synthetic follow-up note',
};
const available = async () => true;

test('reopens an ordered preparation by its original appointment and resolves deleted references', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-preparation-'));
  const path = join(directory, 'fixture.sqlite');
  let fixture = openSqliteTestDatabase(path);
  try {
    await runMigrations(fixture.database);
    let records = createRecordRepository(fixture.database);
    const appointments = createAppointmentRepository(records, fixture.database, {
      createId: () => 'visit',
    });
    await appointments.create({ effectiveAt: when, clinicLabel: 'Fixture clinic' });
    await records.put('source_record', {
      ...metadata,
      id: 'report',
      sourceKind: 'medical_document',
      title: 'Synthetic report',
    });
    expect((await readVisitPreparation(records, 'visit')).recent).toMatchObject([{ id: 'report' }]);
    const token = await saveVisitPreparation(records, 'visit', when, null, preparation, available);
    await expect(
      saveVisitPreparation(records, 'visit', when, null, preparation, available),
    ).rejects.toThrow('changed');
    await appointments.update('visit', { effectiveAt: later });
    await expect(
      saveVisitPreparation(records, 'visit', when, token, preparation, available),
    ).rejects.toThrow('changed');
    fixture.close();

    fixture = openSqliteTestDatabase(path);
    await runMigrations(fixture.database);
    records = createRecordRepository(fixture.database);
    await expect(readVisitPreparation(records, 'visit')).resolves.toMatchObject({
      preparation,
      references: [{ id: 'report', title: 'Synthetic report', available: true }],
    });
    await expect(readVisitPreparation(records, 'different-visit')).resolves.toMatchObject({
      preparation: null,
    });
    await records.sourceRecords.delete('report');
    await expect(readVisitPreparation(records, 'visit')).resolves.toMatchObject({
      preparation,
      recent: [],
      references: [{ id: 'report', title: undefined, available: false }],
    });
    let proofs = 0;
    await expect(
      saveVisitPreparation(
        records,
        'visit',
        later,
        token,
        {
          ...preparation,
          note: 'Write must roll back',
        },
        async () => ++proofs < 3,
      ),
    ).rejects.toThrow('unavailable');
    await expect(readVisitPreparation(records, 'visit')).resolves.toMatchObject({ preparation });
    await records.delete('appointment', 'visit');
    await expect(
      saveVisitPreparation(records, 'visit', later, token, preparation, available),
    ).rejects.toThrow('changed');
    await records.deleteAllLocalData();
    await expect(readVisitPreparation(records, 'visit')).resolves.toMatchObject({
      preparation: null,
    });
  } finally {
    fixture.close();
    rmSync(directory, { recursive: true });
  }
});
