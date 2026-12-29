import { createRecordRepository } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { readSavedDailyReportArtifact } from '../../../storage/dailyReportArtifactValidation';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { createDailyReportService } from '../dailyReportService';
import { parseReportModelResponse } from '../dailyReportModelAnalysis';
import { prepareDailyAppleOwnerFixture } from '../testSupport/dailyAppleOwnerFixture';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

import { scriptDailyNoRelevantQuote } from '../testSupport/dailyNoRelevantDocumentQuoteFixture';
import {
  noRelevantQuoteCases,
  prepareUnreadDocumentQuoteControls,
} from '../testSupport/dailyUnreadDocumentQuoteFixture';

const runId = 'synthetic-daily-no-quote';
const finalStages = ['task_response', 'DailyDocumentQuoteRanges'];

afterEach(() => jest.restoreAllMocks());

test.each(noRelevantQuoteCases)(
  'Daily uses an owned optional no-quote result (%s)',
  async (mode, expectsWriter, saves, failure) => {
    const connection = openSqliteTestDatabase(':memory:');
    try {
      const { database } = connection;
      const fixture = await prepareDailyAppleOwnerFixture(database);
      const { controller, supplement, excerpt, appointment, readSources } =
        fixture;
      const records = createRecordRepository(database);
      const witness = await prepareUnreadDocumentQuoteControls(
        database,
        records,
        fixture,
        mode,
      );
      if (mode === 'underlying document is the only evidence') {
        await records.delete('health_observation', reportObservation.id);
        await records.delete('appointment', appointment.id);
      }
      const {
        authorizer,
        stream,
        scopes,
        generate,
        resolveSelected,
        schema,
        databaseCurrent,
        writerToolNames,
      } = scriptDailyNoRelevantQuote(fixture, records, runId, mode);
      const report = await createDailyReportService({
        database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => runId,
        openNativeDailyDocumentOwner: dailyDocumentOwner(databaseCurrent),
        resolveSelected,
        consent: { authorize: authorizer },
      })(reportRequest(controller.signal));
      const persisted = await readAtomicReportPersistence(database, runId);
      expect(scopes).toEqual([
        ...finalStages,
        // A quote step that was cut is asked for once more, like the report itself.
        ...(mode === 'unfinished quote' ? finalStages.slice(-1) : []),
        ...(expectsWriter ? ['task_response'] : []),
      ]);
      expect(generate).toHaveBeenCalledTimes(scopes.length);
      // Every native send is the private stream with the same Daily owner.
      expect(stream).toHaveBeenCalledTimes(scopes.length);
      expect(authorizer).not.toHaveBeenCalled();
      expect(resolveSelected).toHaveBeenCalledTimes(1);
      if (expectsWriter) {
        if (mode === 'select unread same-document sibling only')
          expect(writerToolNames()).toContain(appDataReads.documents);
        else expect(writerToolNames()).not.toContain(appDataReads.documents);
      }
      if (mode === 'actual source deletion')
        expect((await readSources())[2]).toBeNull();
      if (!saves) {
        if (witness && report.status === 'completed') {
          expect(
            report.report.observations.flatMap(row => row.sourceReferences),
          ).toContainEqual(witness);
          expect(persisted.heads).toHaveLength(1);
          expect(
            (await readSavedDailyReportArtifact(database, runId))?.report,
          ).toEqual(report.report);
        }
        expect(report).toMatchObject({
          status: 'failed',
          ...(failure ? { code: failure } : {}),
        });
        expect(persisted).toEqual({ heads: [], row: [] });
        return;
      }
      expect(report.status).toBe('completed');
      if (report.status !== 'completed') throw new Error('Daily did not save.');
      expect(persisted.heads).toHaveLength(1);
      expect(persisted.row).toHaveLength(1);
      if (mode !== 'valid nonempty quote') {
        expect(schema()).toMatchObject({
          kind: 'object',
          properties: expect.arrayContaining([
            expect.objectContaining({
              name: 'ranges',
              schema: expect.objectContaining({
                kind: 'array',
                minimumElements: 0,
                maximumElements: 2,
              }),
            }),
          ]),
        });
      }
      const refs = [
        ...report.report.observations,
        ...report.report.supportedContext,
      ].flatMap(item => item.sourceReferences);
      expect(refs).toContainEqual(
        witness ?? {
          source: 'health_observation',
          recordId: reportObservation.id,
        },
      );
      const excerptRef = { source: 'evidence_span', recordId: excerpt.id };
      if (mode === 'valid nonempty quote')
        expect(refs).toContainEqual(excerptRef);
      else {
        expect(refs).not.toContainEqual(excerptRef);
        expect(JSON.stringify(report.report)).not.toContain(supplement);
      }
      expect(JSON.stringify(report.report)).not.toContain(
        'Unsupported summary.',
      );
      expect(
        (await readSavedDailyReportArtifact(database, runId))?.report,
      ).toEqual(report.report);
    } finally {
      connection.close();
    }
  },
);

test('a guidance-only selection cannot substitute the skipped first excerpt', () => {
  const selected = { indexes: [1] };
  const guidance = { text: 'Reviewed guidance.', role: 'guidance' as const };
  expect(
    parseReportModelResponse(selected, [
      {
        text: 'Owned excerpt with no usable quote.',
        unavailableAsEvidence: true,
      },
      guidance,
    ]),
  ).toBeNull();
  expect(
    parseReportModelResponse(selected, [
      { text: 'An available observation.' },
      guidance,
    ]),
  ).toEqual({ indexes: [1] });
});
