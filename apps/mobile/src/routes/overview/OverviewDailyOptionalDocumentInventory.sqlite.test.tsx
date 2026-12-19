import '../../../test-support/mocks/conversationExecution';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { limitationLabel } from '../../aiFeatures/integration/dailyReportCoveragePresentation';
import {
  failTransactionQuery,
  isRankedDailyObservationStatement,
  prepareReportDatabase,
  reportObservation,
  reportProvider,
  reportRequest,
  reportService,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { makeMedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportRecords';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import {
  dailyArtifactFixture,
  identity,
} from './testSupport/overviewDailyArtifactTestFixture';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

const doc = syntheticCheckupDocument(
  undefined,
  'synthetic-inventory-checkup.pdf',
  '공복혈당 103 mg/dL',
);
const beforeReport = '2035-01-01T06:00:00.000Z';
const coverage = {
  source: 'medical_document',
  status: 'unknown',
  limitationCodes: ['document_inventory_unavailable'],
};
const failure =
  '[op-sqlite] SQLite error code: 5, description: database is locked';
function isInventory(query: string) {
  return (
    query.includes('FROM source_records r') &&
    query.includes("'medical_document'") &&
    query.includes('ORDER BY r.ingested_at')
  );
}

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test('Overview generates, saves and reopens an owned Daily through a transient optional document inventory failure', async () => {
  const fixture = await dailyArtifactFixture();
  const { database, generate } = fixture;
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
  await saveSyntheticDocument(database, doc, undefined, beforeReport);
  let faults = 0;
  const transaction = database.transaction.bind(database);
  const inject = jest.spyOn(database, 'transaction').mockImplementation(work =>
    transaction(tx =>
      work({
        ...tx,
        execute(query, args) {
          if (isInventory(query)) {
            faults++;
            return Promise.reject(new Error(failure));
          }
          return tx.execute(query, args);
        },
      }),
    ),
  );
  const dashboard = () => (
    <Mounted active store={fixture.store} services={fixture.services} />
  );
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    view = await render(dashboard());
    await fireEvent.press(
      await screen.findByTestId('overview-artifact-daily-report-create'),
    );
    expect(
      await screen.findByTestId('overview-artifact-daily-report-body'),
    ).toBeVisible();
    await waitFor(() =>
      expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1),
    );
    expect(faults).toBeGreaterThan(0);
    expect(generate).toHaveBeenCalledTimes(2);
    const requests = generate.mock.calls.map(([request]) => request);
    const opening = requests.find(
      item =>
        item.messages[1]?.content === '오늘의 일일 보고서를 만들어 주세요.',
    );
    expect(opening).toBeDefined();
    const writer = requests.find(item => item !== opening);
    expect(JSON.parse(writer?.messages[1]?.content as string)).toHaveProperty(
      'facts',
    );
    const firstRequest = JSON.stringify(writer);
    expect(firstRequest).toContain('72');
    expect(firstRequest).not.toContain('공복혈당 103 mg/dL');
    const original = await fixture.reportStorage.lookup(
      identity,
      undefined,
      'saved-source',
    );
    if (original.status !== 'saved')
      throw new Error('Missing verified Daily save.');
    expect(original.report.coverage).toContainEqual(coverage);
    expect(limitationLabel('document_inventory_unavailable')).toBe(
      '가져온 문서 목록을 확인하지 못해 이번 요약에 반영하지 않았어요.',
    );
    expect(
      original.context.sourceSnapshot.records.map(record => record.recordId),
    ).toContain(reportObservation.id);
    expect(
      original.lineage.some(
        item => item.kind === 'source_record' || item.kind === 'evidence_span',
      ),
    ).toBe(false);
    await view.unmount();
    inject.mockRestore();
    view = await render(dashboard());
    expect(
      await screen.findByTestId('overview-artifact-daily-report-body'),
    ).toBeVisible();
    expect(generate).toHaveBeenCalledTimes(2);
    expect(
      await createDailyReportStorage(database).lookup(
        identity,
        undefined,
        'saved-source',
      ),
    ).toEqual(original);
    const recovered = await reportService(database, fixture.model, {
      createRunId: () => 'synthetic-inventory-recovered',
    })({
      ...reportRequest(),
      mode: { kind: 'revise', expectedRunId: original.runId },
    });
    expect(recovered).toMatchObject({
      status: 'completed',
      report: {
        coverage: expect.arrayContaining([
          expect.objectContaining({
            source: 'medical_document',
            status: 'available',
          }),
        ]),
      },
    });
    expect(generate).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(generate.mock.calls[2])).toContain(
      '공복혈당 103 mg/dL',
    );
  } finally {
    inject.mockRestore();
    await view?.unmount();
    clock.mockRestore();
    AppState.currentState = phase;
    fixture.close();
  }
});

test.each([
  'only document',
  'explicit scope',
  'serious database error',
  'required measurement',
  'unauthorized send',
] as const)(
  'optional inventory does not replace required proof or authorize a send: %s',
  async condition => {
    const connection = openSqliteTestDatabase(':memory:');
    const { database } = connection;
    try {
      await prepareReportDatabase(database);
      if (condition === 'only document')
        await database.execute('DELETE FROM health_observations');
      await saveSyntheticDocument(database, doc, undefined, beforeReport);
      const model = reportProvider();
      const generate = jest.spyOn(model, 'generate');
      const authorize = jest.fn(async () => 'renewal_required' as const);
      const fault = failTransactionQuery(
        database,
        condition === 'required measurement'
          ? isRankedDailyObservationStatement
          : isInventory,
        condition === 'serious database error' ? 'disk I/O error' : failure,
      );
      const result = await reportService(fault, model, {
        remoteProcessing: condition === 'unauthorized send',
        authorize,
      })({
        ...reportRequest(),
        ...(condition === 'explicit scope'
          ? {
              scope: {
                sourceIds: [
                  reportObservation.id,
                  makeMedicalDocumentSourceRecord(doc, beforeReport).id,
                ],
              },
            }
          : {}),
      });
      expect(result).toEqual({
        status: 'failed',
        code:
          condition === 'unauthorized send'
            ? 'consent_required'
            : 'source_read_failed',
      });
      if (condition === 'unauthorized send')
        expect(authorize).toHaveBeenCalledTimes(1);
      expect(generate).not.toHaveBeenCalled();
      expect(
        (await database.execute('SELECT active_run_id FROM daily_report_heads'))
          .rows,
      ).toHaveLength(0);
    } finally {
      connection.close();
    }
  },
);
