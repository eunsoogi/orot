import { VisitQuestionCreateSchema } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { prepareReportDatabase } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { markCurrentVisitPeriod } from '../../storage/legacyVisitPeriodQuarantine';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import { createGeneratedReportReader } from '../readers';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

test('opens an amended value for the original typed Visit period without adopting a new question', async () => {
  const connection = openFinalSaveSqlite(true);
  const { database } = connection;
  try {
    await prepareReportDatabase(database);
    await ensureHealthContextGeneration(database);
    const records = createRecordRepository(database);
    await records.put('appointment', appointment);
    let owned = true;
    jest
      .mocked(currentCanonicalEvidenceOwner)
      .mockImplementation(() => (owned ? database : undefined));
    jest
      .mocked(isCurrentLocalRecordRepository)
      .mockImplementation(candidate => candidate === records && owned);
    const openData = jest.fn(async () => {
      throw new Error(
        'A saved period needs no provider or new feature session',
      );
    });
    const reader = createGeneratedReportReader(
      database,
      { records: async () => records, data: openData },
      candidate => candidate === database && owned,
    );
    const scope = {
      kind: 'health_context_period',
      version: 1,
      topic: 'measurements',
      window: {
        fromInclusive: '2035-03-10T00:00:00Z',
        toExclusive: '2035-03-11T00:00:00Z',
        timeZone: 'UTC',
      },
    } as const;
    const observation = {
      ...healthObservation(
        'exact-period-bp',
        'blood pressure systolic',
        '2035-03-10T02:00:00Z',
      ),
      ingestedAt: '2035-03-10T02:00:00Z',
      value: { kind: 'quantity' as const, amount: 111, unit: 'mmHg' },
    };
    await records.put('health_observation', observation);
    const original = await readHealthContextReport(database, scope.window, [
      scope.topic,
    ]);
    const question = VisitQuestionCreateSchema.parse({
      id: 'exact-period-question',
      appointmentId: appointment.id,
      effectiveAt: appointment.effectiveAt,
      position: 1,
      recordedAt: '2035-03-11T12:00:00Z',
      ingestedAt: '2035-03-11T12:00:00Z',
      provenance: { origin: 'derived', sourceRecordIds: [appointment.id] },
      reviewState: { status: 'unreviewed' },
      questionText: '합성 혈압 기록을 진료에서 확인할까요?',
      rationale: '합성 건강 기간을 다시 열어요.',
      priority: 'routine',
      evidenceSpanIds: [],
      healthContextSources: [
        {
          scope,
          revision: healthContextRevision(scope, original),
          deletionGeneration: original.deletionGeneration,
        },
      ],
    });
    await records.transaction(async (writer, tx) => {
      await writer.put('visit_question', question);
      if (!tx) throw new Error('Missing exact write transaction');
      await markCurrentVisitPeriod(tx, question);
    });
    await records.put('health_observation', {
      ...observation,
      value: { ...observation.value, amount: 133 },
    });
    const signal = new AbortController().signal;
    const row = (await reader.list()).find(
      item => item.kind === 'visit_questions',
    );
    if (!row) throw new Error('Expected exact Visit catalog row');
    const detail = await reader.read(row, signal, undefined, undefined, true);
    const target = detail?.visitQuestions?.[0]?.sourceLinks?.[0];
    if (!target) throw new Error('Expected exact saved Visit period link');
    expect(target.visitQuestion).toMatchObject({
      id: question.id,
      savedPeriod: { revision: question.healthContextSources?.[0]?.revision },
    });
    const resolved = await reader.savedVisitSource?.(
      target,
      signal,
      () => true,
    );
    if (!resolved) throw new Error('Expected admitted exact saved period');
    const shown = await resolved.read(signal);
    expect(openData).not.toHaveBeenCalled();
    expect(shown.status).toBe('available');
    if (
      shown.status !== 'available' ||
      shown.document.sourceKind !== 'health_context_period'
    )
      throw new Error('Expected exact local period');
    expect(shown.document.scope).toEqual(scope);
    expect(shown.document.report.quantities).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          concept: 'blood pressure systolic',
          days: expect.arrayContaining([
            expect.objectContaining({ latest: 133 }),
          ]),
        }),
      ]),
    );
    await records.put('visit_question', {
      ...question,
      rationale: '다른 버전은 보여주지 않아요.',
    });
    expect(await resolved.read(signal)).toEqual({
      status: 'unavailable',
    });
    owned = false;
    expect(await resolved.read(signal)).toEqual({
      status: 'unavailable',
    });
  } finally {
    jest.mocked(currentCanonicalEvidenceOwner).mockReset();
    jest.mocked(isCurrentLocalRecordRepository).mockReset();
    connection.close();
  }
});
