import '../../../test-support/mocks/unlockedDevice';
import { createRecordRepository } from '@orot/storage';
import { prepareReportDatabase } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { createGeneratedReportReader } from '../readers';
import { seedSavedVisitRecordsPeriod } from '../testSupport/savedVisitRecordsPeriodFixture';
import { AppState } from 'react-native';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);
const absent = { status: 'unavailable' };
async function fixture(mode: 'settled' | 'unsettled unchanged legacy') {
  const c = openFinalSaveSqlite(true);
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  await prepareReportDatabase(c.database);
  await ensureHealthContextGeneration(c.database);
  const records = createRecordRepository(c.database);
  const data = jest.fn(async () => {
    throw new Error('must not open provider or new feature owner');
  });
  let owner = true;
  jest
    .mocked(currentCanonicalEvidenceOwner)
    .mockImplementation(() => (owner ? c.database : undefined));
  jest
    .mocked(isCurrentLocalRecordRepository)
    .mockImplementation(r => owner && r === records);
  const reader = createGeneratedReportReader(
    c.database,
    { records: async () => records, data },
    db => owner && db === c.database,
  );
  const seed = await seedSavedVisitRecordsPeriod(c.database, records, mode);
  const read = async () => {
    const row = (await reader.list()).find(
      item => item.kind === 'visit_questions',
    );
    expect(row).toBeDefined();
    return reader.read(
      row!,
      new AbortController().signal,
      undefined,
      undefined,
      true,
    );
  };
  return {
    c,
    records,
    seed,
    reader,
    read,
    data,
    retire() {
      owner = false;
    },
    close() {
      jest.mocked(currentCanonicalEvidenceOwner).mockReset();
      jest.mocked(isCurrentLocalRecordRepository).mockReset();
      AppState.currentState = previous;
      c.close();
    },
  };
}

test('a historical verified-owned unchanged legacy period does not hide its unrelated saved parent sibling', async () => {
  const f = await fixture('unsettled unchanged legacy');
  try {
    const plain = {
      ...f.seed.question,
      id: 'unrelated-saved-question',
      position: 2,
      questionText: '별도로 저장한 진료 질문',
      healthContextSources: undefined,
    };
    await f.records.put('visit_question', plain);
    const body = await f.read();
    expect(f.data).not.toHaveBeenCalled();
    expect(body?.visitQuestions?.map(q => q.questionText)).toEqual([
      f.seed.question.questionText,
      plain.questionText,
    ]);
  } finally {
    f.close();
  }
});

test('current settled source retires during SQLite scan and wrong same-app selector never reads typed data', async () => {
  const f = await fixture('settled');
  try {
    const body = await f.read();
    expect(body?.visitQuestions?.[0]?.sourceLinks).toHaveLength(1);
    const target = body!.visitQuestions![0]!.sourceLinks![0]!;
    if (!('savedPeriod' in target.visitQuestion)) throw new Error('Wrong kind');
    const signal = new AbortController().signal;
    const statements: string[] = [];
    f.c.hooks.beforeStatement = q => statements.push(q);
    f.c.hooks.direct = q => statements.push(q);
    const invalid = {
      ...target,
      visitQuestion: {
        ...target.visitQuestion,
        savedPeriod: { ...target.visitQuestion.savedPeriod, revision: 'wrong' },
      },
    };
    expect(
      await f.reader.savedVisitSource?.(invalid, signal, () => true),
    ).toBeUndefined();
    expect(statements.some(q => /health_observations/.test(q))).toBe(false);
    const opened = await f.reader.savedVisitSource?.(
      target,
      signal,
      () => true,
    );
    expect(opened).toBeDefined();
    f.c.hooks.beforeStatement = q => {
      statements.push(q);
      if (/SELECT.+health_observations/is.test(q)) f.retire();
    };
    await expect(opened!.read(signal)).resolves.toEqual(absent);
    expect(statements.some(q => /SELECT.+health_observations/is.test(q))).toBe(
      true,
    );
    expect(
      statements.some(q => /\b(?:INSERT|UPDATE|DELETE|CREATE)\s/i.test(q)),
    ).toBe(false);
    expect(f.data).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('a newly added unproved sibling cannot invalidate opening the unchanged current exact saved period', async () => {
  const f = await fixture('settled');
  try {
    const body = await f.read();
    const target = body!.visitQuestions![0]!.sourceLinks![0]!;
    if (!('savedPeriod' in target.visitQuestion)) throw new Error('Wrong kind');
    const signal = new AbortController().signal;
    const prior = await f.reader.savedVisitSource?.(target, signal, () => true);
    expect(prior).toBeDefined();
    const sibling = {
      ...f.seed.question,
      id: 'unproved-legacy-sibling',
      position: 2,
      questionText: '새로 가져온 다른 진료 질문',
    };
    await f.records.put('visit_question', sibling);
    expect(await prior!.read(signal)).toMatchObject({ status: 'available' });
    const opened = await f.reader.savedVisitSource?.(
      target,
      signal,
      () => true,
    );
    expect(opened).toBeDefined();
    expect(await opened!.read(signal)).toMatchObject({ status: 'available' });
    expect(f.data).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('a lookalike copied catalog row keeps its saved body but never issues a typed period', async () => {
  const f = await fixture('settled');
  try {
    const row = (await f.reader.list()).find(
      item => item.kind === 'visit_questions',
    );
    if (!row) throw Error('Missing authenticated catalog row');
    const signal = new AbortController().signal;
    const detail = await f.reader.read(row, signal, undefined, undefined, true);
    expect(detail?.visitQuestions?.[0]?.sourceLinks).toHaveLength(1);
    const copied = await f.reader.read(
      { ...row },
      signal,
      undefined,
      undefined,
      true,
    );
    expect(copied?.visitQuestions?.[0]?.questionText).toBe(
      f.seed.question.questionText,
    );
    expect(copied?.visitQuestions?.[0]?.sourceLinks).toBeUndefined();
    expect(f.data).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('pending original typed-period admission cannot adopt a changed request', async () => {
  const f = await fixture('settled');
  try {
    const body = await f.read();
    const valid = body?.visitQuestions?.[0]?.sourceLinks?.[0];
    if (!valid || !('savedPeriod' in valid.visitQuestion))
      throw Error('Missing owned period');
    const invalid = {
      ...valid,
      visitQuestion: {
        ...valid.visitQuestion,
        savedPeriod: {
          ...valid.visitQuestion.savedPeriod,
          revision: 'not-the-saved-revision',
        },
      },
    };
    const signal = new AbortController().signal;
    const pending = f.reader.savedVisitSource?.(invalid, signal, () => true);
    invalid.visitQuestion.savedPeriod.revision =
      valid.visitQuestion.savedPeriod.revision;
    expect(await pending).toBeUndefined();
    expect(
      await f.reader.savedVisitSource?.(valid, signal, () => true),
    ).toBeDefined();
    expect(f.data).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
