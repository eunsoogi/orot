// The exam date is user-confirmed, never inferred; values are synthetic.
import { runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { readCurrentEvidenceChunks } from '../../healthEvidence/currentEvidenceChunks';
import { createMedicalDocumentExamDateService } from '../medicalDocumentExamDateService';
import {
  medicalDocumentExamDate,
  medicalDocumentExamTimestamp,
} from '../medicalDocumentExamDate';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../testSupport/syntheticCheckupDocument';

test.each([
  [
    '2035-02-20',
    'Asia/Seoul',
    '2035-02-20T00:00:00+09:00',
    '2035-02-19T15:00:00.000Z',
  ],
  [
    '2035-02-20',
    'UTC',
    '2035-02-20T00:00:00+00:00',
    '2035-02-20T00:00:00.000Z',
  ],
  [
    '2035-07-04',
    'America/New_York',
    '2035-07-04T00:00:00-04:00',
    '2035-07-04T04:00:00.000Z',
  ],
])(
  '%s in %s keeps the calendar date and the local-day start instant',
  (localDate, timeZone, stored, instant) => {
    const value = medicalDocumentExamTimestamp(localDate, timeZone);
    expect(value).toBe(stored);
    expect(new Date(value!).toISOString()).toBe(instant);
    expect(medicalDocumentExamDate({ effectiveAt: value })).toBe(localDate);
  },
);

test('an invalid date is rejected instead of guessed', () => {
  expect(medicalDocumentExamTimestamp('2035-02-30', 'UTC')).toBeUndefined();
  expect(medicalDocumentExamDate({})).toBeNull();
});

test('setting and clearing the exam date updates the source, every excerpt and the AI chunk', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const document = syntheticCheckupDocument();
    const repository = await saveSyntheticDocument(database, document);
    const setExamDate = createMedicalDocumentExamDateService(
      async () => repository,
    );
    const savedResult = await setExamDate(
      document.id,
      '2035-02-20',
      'Asia/Seoul',
    );
    if (savedResult.status !== 'saved')
      throw new Error('Expected a read-back.');
    const saved = savedResult.document;
    expect(saved.effectiveAt).toBe('2035-02-20T00:00:00+09:00');
    expect(saved.evidenceSpans.map(span => span.effectiveAt)).toEqual([
      '2035-02-20T00:00:00+09:00',
    ]);
    const [dated] = await readCurrentEvidenceChunks(database, [
      { kind: 'evidence_span', id: document.sections[0]!.id },
    ]);
    expect(dated!.text).toContain('"examDate":"2035-02-20"');
    expect(dated!.metadata.effectiveTime).toBe('2035-02-20T00:00:00+09:00');

    const clearedResult = await setExamDate(document.id, null, 'Asia/Seoul');
    if (clearedResult.status !== 'saved')
      throw new Error('Expected a read-back.');
    const cleared = clearedResult.document;
    expect(cleared.effectiveAt).toBeUndefined();
    expect(cleared.evidenceSpans[0]!.effectiveAt).toBeUndefined();
    expect(cleared.ingestedAt).toBe(saved.ingestedAt);
  } finally {
    close();
  }
});

test('a missing document is refused without writing', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const repository = await saveSyntheticDocument(
      database,
      syntheticCheckupDocument(),
    );
    const setExamDate = createMedicalDocumentExamDateService(
      async () => repository,
    );
    await expect(
      setExamDate('missing-document', '2035-02-20', 'UTC'),
    ).rejects.toMatchObject({ code: 'STALE_DOCUMENT' });
  } finally {
    close();
  }
});

test('a failed read after the commit reports a stored date, not a save failure', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const document = syntheticCheckupDocument();
    const repository = await saveSyntheticDocument(database, document);
    const failingReadBack = {
      ...repository,
      transaction: repository.transaction.bind(repository),
      sourceRecords: {
        ...repository.sourceRecords,
        get: async () => {
          throw new Error('Synthetic read-back failure.');
        },
      },
    };
    const setExamDate = createMedicalDocumentExamDateService(
      async () => failingReadBack,
    );
    await expect(
      setExamDate(document.id, '2035-02-20', 'Asia/Seoul'),
    ).resolves.toEqual({ status: 'saved_unconfirmed', examDate: '2035-02-20' });
    // The commit is real: the stored source carries the confirmed date.
    expect(
      (await repository.get('source_record', document.id))?.effectiveAt,
    ).toBe('2035-02-20T00:00:00+09:00');
  } finally {
    close();
  }
});
