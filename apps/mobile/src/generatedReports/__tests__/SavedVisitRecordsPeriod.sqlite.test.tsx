import { createRecordRepository } from '@orot/storage';
import { prepareReportDatabase } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { markCurrentVisitPeriod } from '../../storage/legacyVisitPeriodQuarantine';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import { currentCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../../storage/secureDatabase';
import '../../../test-support/mocks/unlockedDevice';
import '../testSupport/mockReportReader';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../readers';
import { seedSavedVisitRecordsPeriod } from '../testSupport/savedVisitRecordsPeriodFixture';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import type { GeneratedReportCitationSelection } from '../types';

jest.mock('../../storage/canonicalEvidenceOwner');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

const unavailable = { status: 'unavailable' };

test.each([
  'settled',
  'unsettled edited legacy',
  'unsettled unchanged legacy',
  'quarantined',
] as const)('independent full Records Visit period: %s', async mode => {
  const connection = openFinalSaveSqlite(true);
  const { database } = connection;
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  try {
    await prepareReportDatabase(database);
    await ensureHealthContextGeneration(database);
    const records = createRecordRepository(database);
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
    const { question, scope } = await seedSavedVisitRecordsPeriod(
      database,
      records,
      mode,
    );
    const signal = new AbortController().signal;
    const row = (await reader.list()).find(
      item => item.kind === 'visit_questions',
    );
    if (!row) throw new Error('Expected exact Visit catalog row');
    const sql: string[] = [];
    connection.hooks.beforeStatement = query => {
      sql.push(query);
    };
    connection.hooks.direct = query => {
      sql.push(query);
    };
    const detail = await reader.read(row, signal, undefined, undefined, true);
    connection.hooks.beforeStatement = undefined;
    connection.hooks.direct = undefined;
    const eagerMeasurements = sql.filter(
      query =>
        /\bSELECT\b/i.test(query) && /\bhealth_observations\b/.test(query),
    );
    expect(openData).not.toHaveBeenCalled();
    if (mode !== 'settled') {
      const unchanged = mode === 'unsettled unchanged legacy';
      expect(eagerMeasurements.length > 0).toBe(mode.startsWith('unsettled'));
      if (unchanged) {
        expect(detail?.visitQuestions?.[0]?.questionText).toBe(
          question.questionText,
        );
        // The legacy body's existing settlement is not an authority for this new link.
        expect(detail?.visitQuestions?.[0]?.sourceLinks).toBeUndefined();
      } else expect(detail).toBeNull();
      const stored = await database.execute(
        'SELECT status FROM visit_period_policy WHERE question_id=?',
        [question.id],
      );
      expect(stored.rows).toEqual([
        { status: unchanged ? 'current' : 'quarantined' },
      ]);
      return;
    }
    expect(detail?.visitQuestions?.[0]?.questionText).toBe(
      question.questionText,
    );
    expect(eagerMeasurements).toHaveLength(0);
    const target = detail?.visitQuestions?.[0]?.sourceLinks?.[0];
    if (!target) throw new Error('Expected exact saved Visit period link');
    expect(Object.keys(target.visitQuestion).sort()).toEqual([
      'id',
      'revision',
      'savedPeriod',
      'version',
    ]);
    expect(target.visitQuestion).toMatchObject({
      id: question.id,
      savedPeriod: { revision: question.healthContextSources?.[0]?.revision },
    });
    const sourceSelection = jest.fn(
      (_selection: GeneratedReportCitationSelection) => true,
    );
    jest.mocked(openGeneratedReportReader).mockResolvedValue(reader);
    const screenDetail = await render(
      <GeneratedReportDetailDestination
        active
        row={row}
        openReportSource={sourceSelection}
      />,
    );
    expect(await screen.findByText(question.questionText)).toBeVisible();
    await fireEvent.press(screen.getByTestId('next-visit-source-0-0'));
    const selection = sourceSelection.mock.calls[0]?.[0];
    if (!selection) throw new Error('No mounted exact source selection');
    await screenDetail.unmount();
    const denied = await render(
      <GeneratedReportSourceDestination
        active
        selection={{ ...selection }}
        routeKey="visit-period"
        onBack={jest.fn()}
      />,
    );
    expect(
      await screen.findByTestId('generated-report-source-unavailable'),
    ).toBeVisible();
    await denied.unmount();
    const view = await render(
      <GeneratedReportSourceDestination
        active
        selection={selection}
        routeKey="visit-period"
        onBack={jest.fn()}
      />,
    );
    await fireEvent.press(
      await screen.findByTestId('ai-feature-source-section-1'),
    );
    expect((await screen.findAllByText(/^133(?:\s|$)/)).length).toBeGreaterThan(
      0,
    );
    expect(screen.queryAllByText(/^111(?:\s|$)/)).toEqual([]);
    await view.unmount();
    const openSql: string[] = [];
    connection.hooks.beforeStatement = query => {
      openSql.push(query);
    };
    connection.hooks.direct = query => {
      openSql.push(query);
    };
    const resolved = await reader.savedVisitSource?.(
      target,
      signal,
      () => true,
    );
    if (!resolved) throw new Error('Expected admitted exact saved period');
    expect(
      openSql.some(query => /SELECT.+health_observations/is.test(query)),
    ).toBe(false);
    const shown = await resolved.read(signal);
    expect(
      openSql.some(query => /SELECT.+health_observations/is.test(query)),
    ).toBe(true);
    expect(
      openSql.some(query => /\b(?:INSERT|UPDATE|DELETE|CREATE)\s/i.test(query)),
    ).toBe(false);
    connection.hooks.beforeStatement = undefined;
    connection.hooks.direct = undefined;
    expect(openData).not.toHaveBeenCalled();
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
    const cancelled = new AbortController();
    connection.hooks.beforeStatement = query => {
      if (/SELECT.+health_observations/is.test(query)) cancelled.abort();
    };
    expect(await resolved.read(cancelled.signal)).toEqual(unavailable);
    connection.hooks.beforeStatement = undefined;
    owned = false;
    expect(await resolved.read(signal)).toEqual(unavailable);
    owned = true;

    await database.execute(
      "UPDATE visit_period_policy SET status='quarantined' WHERE question_id=?",
      [question.id],
    );
    expect(await resolved.read(signal)).toEqual(unavailable);
    await database.execute(
      "UPDATE visit_period_policy SET status='current' WHERE question_id=?",
      [question.id],
    );
    expect((await resolved.read(signal)).status).toBe('available');

    await records.put('visit_question', {
      ...question,
      rationale: '다른 버전은 보여주지 않아요.',
    });
    expect(await resolved.read(signal)).toEqual(unavailable);
    // Identical replacement must not inherit an old selector.
    await records.delete('visit_question', question.id);
    await records.transaction(async (writer, tx) => {
      await writer.put('visit_question', question);
      if (!tx) throw new Error('Missing exact replacement transaction');
      await markCurrentVisitPeriod(tx, question);
    });
    expect(await resolved.read(signal)).toEqual(unavailable);
    expect(
      await reader.savedVisitSource?.(target, signal, () => true),
    ).toBeUndefined();
  } finally {
    jest.mocked(currentCanonicalEvidenceOwner).mockReset();
    jest.mocked(isCurrentLocalRecordRepository).mockReset();
    AppState.currentState = phase;
    jest.mocked(openGeneratedReportReader).mockReset();
    connection.close();
  }
});
